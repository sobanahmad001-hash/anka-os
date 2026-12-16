-- Files belong to an existing private question OR a shared discussion post.
-- Storage paths never contain a client filename. Only a committed message grants reads.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('sphere-workshop-files','sphere-workshop-files',false,10485760,
 array['image/png','image/jpeg','image/webp','application/pdf','text/plain','text/markdown','text/csv',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 'application/vnd.openxmlformats-officedocument.presentationml.presentation','video/mp4','video/webm']);

create table private.workshop_files(
 path text primary key,
 question uuid references private.team_questions(id) on delete cascade,
 discussion uuid references private.team_discussion(id) on delete cascade,
 filename text not null check(length(filename) between 1 and 160 and filename !~ '[[:cntrl:]/\\]' and
   filename ~* '[.](jpg|jpeg|png|webp|pdf|txt|md|csv|docx|xlsx|pptx|mp4|webm)$'),
 bytes bigint not null check(bytes between 1 and 10485760),
 position int not null check(position between 1 and 3),
 check(num_nonnulls(question,discussion)=1),
 unique(question,position),unique(discussion,position)
);
alter table private.workshop_files enable row level security;
revoke all on private.workshop_files from public,anon,authenticated,anka_design_only,service_role;

create function private.workshop_object_allowed(object_name text,writing boolean) returns boolean
 language plpgsql stable security definer set search_path='' as $$
declare parts text[]:=string_to_array(object_name,'/'); msg record; lanes text[];
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or auth.role() is distinct from 'anka_design_only'
    or cardinality(parts) is distinct from 4 or parts[1]!~'^[0-9a-f-]{36}$'
    or parts[3] not in ('prepare','post') or parts[4]!~'^[0-9a-f-]{36}$' then return false; end if;
 if writing then
   return parts[2]=auth.uid()::text and exists(select from public.my_project_work_roles() r
     where r.project_id::text=parts[1] and r.lanes&&array['design','manager','content','marketing'])
     and not exists(select from private.workshop_files f where f.path=object_name);
 end if;
 select q.project_id,q.kind,q.source_id into msg from private.workshop_files f
 join private.team_questions q on q.id=f.question where f.path=object_name and q.actor=auth.uid()
 union all
 select d.project_id,d.kind,d.source_id from private.workshop_files f
 join private.team_discussion d on d.id=f.discussion where f.path=object_name;
 if not found then return false; end if;
 if msg.kind in ('workshop_design','workshop_manager','workshop_studio','research_studio','research_manager') then
   select r.lanes into lanes from public.my_project_work_roles() r where r.project_id=msg.project_id;
   return coalesce(case split_part(msg.kind,'_',2)
     when 'manager' then 'manager'=any(lanes)
     when 'design' then 'design'=any(lanes)
     when 'studio' then lanes&&array['marketing','content'] end,false);
 end if;
 return exists(select from private.team_threads(msg.project_id) t where t.kind=msg.kind and t.id=msg.source_id);
end;$$;
revoke all on function private.workshop_object_allowed(text,boolean) from public,anon,authenticated,service_role;
grant execute on function private.workshop_object_allowed(text,boolean) to anka_design_only;

-- Retain the original card boundary. No update, overwrite or anonymous access.
alter policy designer_card_object_boundary on storage.objects using (
 (bucket_id='work-card-files' and (private.design_card_file_allowed(name,false) or private.team_file_read(name)))
 or (bucket_id='sphere-workshop-files' and private.workshop_object_allowed(name,false))
) with check (
 (bucket_id='work-card-files' and private.design_card_file_allowed(name,true))
 or (bucket_id='sphere-workshop-files' and private.workshop_object_allowed(name,true))
);
create policy workshop_bucket_boundary on storage.objects as restrictive for all to public
 using (bucket_id<>'sphere-workshop-files' or current_user='anka_design_only')
 with check (bucket_id<>'sphere-workshop-files' or current_user='anka_design_only');

create function private.workshop_manifest(msg_id uuid,shared boolean) returns jsonb
 language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('path',path,'name',filename,'bytes',bytes) order by position),'[]')
 from private.workshop_files where (shared and discussion=msg_id) or (not shared and question=msg_id)
$$;
create function private.save_workshop_files(project uuid,action text,msg_id uuid,files jsonb,replay boolean)
 returns void language plpgsql set search_path='' as $$
declare item jsonb; i int:=0; obj record; shared boolean:=action='post';
begin
 if jsonb_typeof(files) is distinct from 'array' or jsonb_array_length(files)>3 then raise invalid_parameter_value; end if;
 if replay then
   if private.workshop_manifest(msg_id,shared) is distinct from files then raise unique_violation; end if;
   return;
 end if;
 if files='[]' then return; end if;
 if auth.role() is distinct from 'anka_design_only' or auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 for item in select value from jsonb_array_elements(files) loop
   i:=i+1;
   select o.name,(o.metadata->>'size')::bigint as bytes into obj from storage.objects o
     where o.bucket_id='sphere-workshop-files' and o.name=item->>'path' and o.owner_id=auth.uid()::text
     and o.name=concat_ws('/',project,auth.uid(),action,split_part(o.name,'/',4))
     and split_part(o.name,'/',4)~'^[0-9a-f-]{36}$';
   if not found or obj.bytes is distinct from (item->>'bytes')::bigint then raise insufficient_privilege; end if;
   insert into private.workshop_files(path,question,discussion,filename,bytes,position)
   values(obj.name,case when not shared then msg_id end,case when shared then msg_id end,item->>'name',obj.bytes,i);
 end loop;
end;$$;
revoke all on function private.workshop_manifest(uuid,boolean),private.save_workshop_files(uuid,text,uuid,jsonb,boolean)
 from public,anon,authenticated,anka_design_only,service_role;

-- Extend only the two authorized message writes and history projections. The file
-- manifest is never passed into the model prompt, public search or activity feed.
do $migration$
declare original text; updated text;
begin
 select pg_get_functiondef(oid) into strict original from pg_proc
 where oid='public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure
 and prosecdef and md5(prosrc)='98bf62e71d46dbbe8580018952fb7293';
 updated:=replace(original,'  participants jsonb;', '  was_posted boolean; participants jsonb;');
 updated:=replace(updated,'    select * into strict post from private.team_discussion',E'    was_posted:=not found;\n    select * into strict post from private.team_discussion');
 updated:=replace(updated,'    return jsonb_build_object(''id'',post.id);',$q$
    perform private.save_workshop_files(p_project,p_action,req,coalesce(p_input->'files','[]'),was_posted);
    return jsonb_build_object('id',post.id);$q$);
 updated:=replace(updated,'      return jsonb_build_object(''replay'',true,',$q$
      perform private.save_workshop_files(p_project,p_action,req,coalesce(p_input->'files','[]'),true);
      return jsonb_build_object('replay',true,$q$);
 updated:=replace(updated,'    if length(question.prompt)>24000',$q$
    perform private.save_workshop_files(p_project,p_action,req,coalesce(p_input->'files','[]'),false);
    if length(question.prompt)>24000$q$);
 updated:=replace(updated,'select m.id,m.seq,m.body,','select m.id,private.workshop_manifest(m.id,true) as files,m.seq,m.body,');
 updated:=replace(updated,'select q.id,q.message_id,q.body,','select q.id,private.workshop_manifest(q.id,false) as files,q.message_id,q.body,');
 if array_length(string_to_array(updated,'private.save_workshop_files'),1)<>4
    or array_length(string_to_array(updated,'private.workshop_manifest'),1)<>3
    or strpos(updated,'was_posted:=not found')=0 or strpos(updated,'was_posted boolean')=0 then
    raise exception 'Unexpected collaboration function'; end if;
 execute updated;
end;
$migration$;

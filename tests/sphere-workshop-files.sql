-- Run after sphere-workshop.sql in the disposable portfolio fixture with
-- storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]).
select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare
 p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; who text:=md5('both')::uuid::text;
 prefix text:=p::text||'/'||who||'/'; bucket text:='sphere-workshop-files';
 mine text:=prefix||'prepare/'||gen_random_uuid(); shared text:=prefix||'post/'||gen_random_uuid();
 args jsonb; state jsonb; job jsonb;
begin
 begin
   insert into storage.objects values(bucket,replace(mine,p::text,md5('Future')::uuid::text),'{"size":120}',who);
   raise exception 'Unassigned project';
 exception when insufficient_privilege then null;end;
 insert into storage.objects values(bucket,mine,'{"size":120}',who),(bucket,shared,'{"size":120}',who);
 if exists(select from storage.objects where bucket_id=bucket) then raise exception 'Unsent file visible';end if;
 state:=public.team_work_collaboration(p,'workshop_studio',s);
 args:=jsonb_build_object('id',gen_random_uuid(),'body','My idea','model',md5('model')::uuid,'stamp',state->'stamp',
  'files',jsonb_build_array(jsonb_build_object('name','Private.pdf','path',mine,'bytes',120)));
 job:=public.team_work_collaboration(p,'workshop_studio',s,'prepare',args);
 perform public.team_work_collaboration(p,'workshop_studio',s,'prepare',args);
 if public.team_work_collaboration(p,'workshop_studio',s,'execution',job)->>'prompt' like '%Private.pdf%' then raise exception 'File in prompt';end if;
 if public.team_work_collaboration(p,'workshop_studio',s)#>>'{questions,-1,files,0,path}' is distinct from mine then raise exception 'Private file missing';end if;
 args:=args||jsonb_build_object('id',gen_random_uuid(),'body','Team review');
 begin perform public.team_work_collaboration(p,'page',s,'post',args);raise exception 'Private attachment reused';exception when insufficient_privilege then null;end;
 args:=jsonb_set(jsonb_set(args,'{files,0,path}',to_jsonb(shared)),'{files,0,name}','"Draft.png"');
 perform public.team_work_collaboration(p,'page',s,'post',args);
 perform public.team_work_collaboration(p,'page',s,'post',args);
 begin perform public.team_work_collaboration(p,'page',s,'post',args-'files');raise exception 'Changed attachments on retry';exception when unique_violation then null;end;
 if (select count(*) from storage.objects where bucket_id=bucket)<>2 then raise exception 'Uploader cannot download';end if;
end;$$;
reset role;
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$begin
 if (select count(*) from storage.objects where bucket_id='sphere-workshop-files')<>1
    or exists(select from storage.objects where name like '%/prepare/%') then raise exception 'Wrong file audience';end if;
 if public.team_work_collaboration(md5('Joined')::uuid,'design_assignment',current_setting('fixture.source_task')::uuid)#>>'{thread,0,files,0,name}' is distinct from 'Draft.png' then raise exception 'Shared file missing';end if;
end;$$;
reset role;
update public.tasks set assigned_to=null where id=current_setting('fixture.source_task')::uuid;
set local role anka_design_only;
do $$begin
 if exists(select from storage.objects where bucket_id='sphere-workshop-files') then raise exception 'Revoked user can read files';end if;
end;$$;
reset role;

begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- New shared messages only. Existing private conversations are never migrated.
create table private.project_shared_chat_messages (
 id uuid primary key,
 organization_id uuid not null,
 project_id uuid not null,
 channel text not null check(channel in ('project','branding','website','marketing')),
 author_id uuid not null references auth.users(id),
 body text not null check(length(body) between 1 and 8000),
 role text not null default 'user' check(role in ('user','assistant')),
 evidence jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 foreign key(project_id,organization_id) references public.projects(id,organization_id)
);
create index project_shared_chat_page on private.project_shared_chat_messages
 (organization_id,project_id,channel,created_at desc,id desc);
alter table private.project_shared_chat_messages enable row level security;
revoke all on private.project_shared_chat_messages from public,anon,authenticated,service_role;

create function private.project_shared_chat_access(p_org uuid,p_project uuid,p_channel text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 if p_channel is null or p_channel not in ('project','branding','website','marketing') then
  raise exception 'Valid project channel required' using errcode='22023';
 end if;
 -- Reuse shared project discussion authorization, including archived project,
 -- inactive organization/member and external-client denial.
 perform private.n3_require_project_member(p_org,p_project);
 if private.can_access_project(p_project) is not true then
  raise exception 'Current project access required' using errcode='42501';
 end if;
end; $$;
revoke all on function private.project_shared_chat_access(uuid,uuid,text) from public,anon,authenticated,service_role;

create function public.read_project_shared_chat(p_org uuid,p_project uuid,p_channel text,
 p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare messages jsonb; more boolean; cursor_value jsonb;
begin
 perform private.project_shared_chat_access(p_org,p_project,p_channel);
 if (p_before is null)<>(p_before_id is null) then raise exception 'Complete cursor required' using errcode='22023'; end if;
 with page as (
  select m.* from private.project_shared_chat_messages m
  where m.organization_id=p_org and m.project_id=p_project and m.channel=p_channel
   and (p_before is null or (m.created_at,m.id)<(p_before,p_before_id))
  order by m.created_at desc,m.id desc limit 51
 ), selected as (select * from page order by created_at desc,id desc limit 50)
 select coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.id) from selected s),'[]'::jsonb),
  (select count(*)>50 from page),
  (select jsonb_build_object('created_at',s.created_at,'id',s.id) from selected s order by s.created_at,s.id limit 1)
 into messages,more,cursor_value;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'channel',p_channel,
  'messages',messages,'has_older',more,'cursor',cursor_value);
end; $$;

create function public.send_project_shared_chat(p_org uuid,p_project uuid,p_channel text,p_request uuid,p_body text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.project_shared_chat_messages; actor uuid:=auth.uid(); message text:=trim(coalesce(p_body,''));
begin
 perform private.project_shared_chat_access(p_org,p_project,p_channel);
 if p_request is null or length(message) not between 1 and 8000 then
  raise exception 'Bounded message and request required' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('project-shared-chat:'||p_request::text,0));
 select * into prior from private.project_shared_chat_messages where id=p_request;
 if found then
  if prior.organization_id is distinct from p_org or prior.project_id is distinct from p_project
   or prior.channel is distinct from p_channel or prior.author_id is distinct from actor or prior.body is distinct from message or prior.role<>'user' then
   raise exception 'Request already used with different message' using errcode='23505'; end if;
  return to_jsonb(prior);
 end if;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body)
 values(p_request,p_org,p_project,p_channel,actor,message) returning * into prior;
 return to_jsonb(prior);
end; $$;
-- Status answers are derived from canonical project records, never from private
-- chat transcripts or a model's remembered account of a prior revision.
create function public.answer_project_shared_chat_status(p_org uuid,p_project uuid,p_channel text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.project_shared_chat_messages; actor uuid:=auth.uid(); records jsonb; complete_count int; total_count int;
begin
 perform private.project_shared_chat_access(p_org,p_project,p_channel);
 if p_request is null then raise exception 'Request required' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('project-shared-chat:'||p_request::text,0));
 select * into prior from private.project_shared_chat_messages where id=p_request;
 if found then
  if prior.organization_id is distinct from p_org or prior.project_id is distinct from p_project
   or prior.channel is distinct from p_channel or prior.author_id is distinct from actor or prior.role<>'assistant'
   or prior.evidence->>'action' is distinct from 'project_status' then
   raise exception 'Request already used' using errcode='23505'; end if;
  return to_jsonb(prior);
 end if;
 select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('content_versions',coalesce((
  select jsonb_agg(to_jsonb(v) order by v.created_at,v.id) from (
   select c.id,c.document_id,c.version,c.title,c.created_at
   from private.work_asset_pins pin join private.work_content_versions c on c.id=pin.asset_id and c.project_id=pin.project_id
   where pin.project_id=p_project and pin.card_kind=r.kind and pin.card_id=r.id and pin.asset_kind='content'
   order by c.created_at desc,c.id desc limit 10
  )v),'[]'::jsonb)) order by r.kind,r.id),'[]'::jsonb),count(*),count(*) filter(where r.status='done')
 into records,total_count,complete_count from (
  select 'project_task'::text kind,t.id,t.title,t.status::text,t.updated_at, null::uuid linked_version_id
  from public.tasks t where t.organization_id=p_org and t.project_id=p_project and t.archived_at is null
  union all
  select 'engagement_work_item',w.id,w.title,w.status::text,w.updated_at,w.linked_artifact_version_id
  from public.work_items w where w.organization_id=p_org and w.project_id=p_project and w.deleted_at is null
 )r;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(p_request,p_org,p_project,p_channel,actor,
  format('%s of %s project Work records are Done. The attached record snapshot is the source for this answer; other statuses and linked versions are shown individually.',complete_count,total_count),
  'assistant',jsonb_build_object('action','project_status','records',records,'observed_at',now(),
   'snapshot_sha256',encode(sha256(convert_to(records::text,'UTF8')),'hex')))
 returning * into prior;
 return to_jsonb(prior);
end; $$;
revoke all on function public.read_project_shared_chat(uuid,uuid,text,timestamptz,uuid),
 public.send_project_shared_chat(uuid,uuid,text,uuid,text),public.answer_project_shared_chat_status(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_project_shared_chat(uuid,uuid,text,timestamptz,uuid),
 public.send_project_shared_chat(uuid,uuid,text,uuid,text),public.answer_project_shared_chat_status(uuid,uuid,text,uuid) to authenticated;
commit;

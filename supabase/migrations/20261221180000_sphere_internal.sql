-- Project Work strategy history. No new work queue, recipients or release authority.
set local lock_timeout='5s';
create table private.sphere_channel_revisions (
 project_id uuid not null references public.projects(id) on delete cascade,
 channel text not null, revision int not null, request_id uuid not null unique,
 actor uuid not null, action text not null, body jsonb not null, fingerprint text not null,
 recorded_at timestamptz not null default clock_timestamp(),primary key(project_id,channel,revision)
);
alter table private.sphere_channel_revisions enable row level security;
revoke all on private.sphere_channel_revisions from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_channel_review(p_project uuid,p_channel text default 'overall',p_action text default 'read',
 p_input jsonb default '{}',p_revision integer default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); org uuid; manage boolean:=false; lanes text[]; lastrow private.sphere_channel_revisions;
 prior private.sphere_channel_revisions; approved jsonb; history jsonb; fp text; can_write boolean;
begin
 if a is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select p.organization_id into org from public.projects p join public.organizations o on o.id=p.organization_id
 where p.id=p_project and p.archived_at is null and o.status='active';
 if org is null then raise insufficient_privilege;end if;
 if auth.role()='anka_design_only' then
   select r.lanes into lanes from public.my_project_work_roles() r where r.project_id=p_project;
   if lanes is null then raise insufficient_privilege;end if;
   manage:='manager'=any(lanes);
 elsif auth.role()='authenticated' and exists(select 1 from public.organization_memberships m where m.user_id=a
  and m.organization_id=org and m.status='active' and m.member_kind='team' and m.role='system_owner') then
   manage:=true;
 else raise insufficient_privilege;end if;
 can_write:=manage or coalesce(lanes && array['content','marketing','design'],false);
 if p_channel is null or p_channel not in ('overall','website','seo','content','social','email','paid','reporting')
  or p_action is null or p_action not in ('read','propose','approve','return') then raise invalid_parameter_value;end if;
 if p_action<>'read' then
  if not can_write or (p_action<>'propose' and not manage) then raise insufficient_privilege;end if;
  if p_request is null or p_revision is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>24000 then raise invalid_parameter_value;end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||p_channel,716));
 end if;
 select * into lastrow from private.sphere_channel_revisions where project_id=p_project and channel=p_channel order by revision desc limit 1;
 if p_action<>'read' then
  fp:=encode(sha256(convert_to(jsonb_build_array(a,p_project,p_channel,p_action,p_revision,p_input)::text,'UTF8')),'hex');
  select * into prior from private.sphere_channel_revisions where request_id=p_request;
  if found then
   if fp<>prior.fingerprint then raise invalid_parameter_value;end if;
  else
   if coalesce(lastrow.revision,0)<>p_revision then raise exception 'Refresh and compare the latest revision.' using errcode='40001';end if;
   if p_action='propose' then
    if p_input-array['objective','activities','indicator','lead','review','result','evidence','cadence']::text[]<>'{}' or
     exists(select from jsonb_each(p_input) where jsonb_typeof(value)<>'string') or
     exists(select from unnest(array['objective','activities','indicator','lead']) k where coalesce(btrim(p_input->>k),'')='') then raise invalid_parameter_value;end if;
   else
    if lastrow.action is distinct from 'propose' or (p_action='return' and coalesce(btrim(p_input->>'reason'),'')='') then raise invalid_parameter_value;end if;
    p_input:=lastrow.body||case when p_action='return' then jsonb_build_object('reason',p_input->>'reason') else '{}'::jsonb end;
   end if;
   insert into private.sphere_channel_revisions(project_id,channel,revision,request_id,actor,action,body,fingerprint)
    values(p_project,p_channel,p_revision+1,p_request,a,p_action,p_input,fp) returning * into lastrow;
  end if;
 end if;
 select body into approved from private.sphere_channel_revisions where project_id=p_project and channel=p_channel and action='approve' order by revision desc limit 1;
 select jsonb_agg(to_jsonb(h) order by h.revision desc) into history from
  (select revision,action,recorded_at,body from private.sphere_channel_revisions where project_id=p_project and channel=p_channel order by revision desc limit 10) h;
 return jsonb_build_object('revision',coalesce(lastrow.revision,0),'manage',manage,'pending',
  (select coalesce(jsonb_agg(channel order by channel),'[]'::jsonb) from
    (select distinct on(channel) channel,action from private.sphere_channel_revisions where project_id=p_project order by channel,revision desc) v
    where action='propose'),'write',can_write,'body',lastrow.body,'status',lastrow.action,'approved',approved,'history',coalesce(history,'[]'));
end;$$;
revoke all on function public.sphere_channel_review(uuid,text,text,jsonb,integer,uuid) from public,anon,service_role;
grant execute on function public.sphere_channel_review(uuid,text,text,jsonb,integer,uuid) to authenticated,anka_design_only;

do $$declare f text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:='''/rpc/sphere_recurrence''';
begin
 if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Unexpected team route guard';end if;
 execute replace(f,anchor,anchor||',''/rpc/sphere_channel_review''');
end;$$;

-- Keep earlier threads, manual posts and recovery. Disable new AI runs on
-- employee sessions even when an older version of the UI is still open.
do $guard$
declare f text:=pg_get_functiondef('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure);
begin
 if f !~ E'\nbegin\n' then raise exception 'Unexpected discussion function'; end if;
 execute regexp_replace(f,E'\nbegin\n',$new$
begin
  if auth.role()='anka_design_only' and p_action in ('prepare','execution') then
    raise insufficient_privilege using message='AI workshop generation is disabled for the team.';
  end if;
$new$);
end;$guard$;

create function public.sphere_owner_reviews(p_org uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or
 not exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
   where m.user_id=auth.uid() and m.organization_id=p_org and o.status='active'
   and m.status='active' and m.role='system_owner' and m.member_kind='team') then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(to_jsonb(v)-'action' order by v.recorded_at),'[]'::jsonb) from
   (select distinct on(r.project_id,r.channel) r.project_id,p.name,r.channel,r.revision,r.action,r.recorded_at
    from private.sphere_channel_revisions r join public.projects p on p.id=r.project_id
    where p.organization_id=p_org and p.archived_at is null order by r.project_id,r.channel,r.revision desc) v
   where v.action='propose');
end;$$;
revoke all on function public.sphere_owner_reviews(uuid) from public,anon,service_role,anka_design_only;
grant execute on function public.sphere_owner_reviews(uuid) to authenticated;

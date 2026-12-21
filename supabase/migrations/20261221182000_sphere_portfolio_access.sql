-- Owner-only extension of an existing connection. The selected project stays
-- the fallback. No existing OAuth, WordPress or publication grant is enlarged.
set local lock_timeout='5s';
create table private.sphere_portfolio_grants(
 actor uuid not null,client_id uuid not null,organization_id uuid not null,anchor uuid not null,
 source_updated timestamptz not null,drafts boolean not null,consented_at timestamptz not null default clock_timestamp(),
 primary key(actor,client_id)
);
alter table private.sphere_portfolio_grants enable row level security;
revoke all on private.sphere_portfolio_grants from public,anon,authenticated,service_role,hybrid_mcp,anka_design_only;

create function public.sphere_portfolio_access(p_client uuid,p_org uuid,p_project uuid,p_mode text default null)
returns text language plpgsql security definer set search_path='' as $$
declare g private.hybrid_oauth_grants; answer text;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select h.* into g from private.hybrid_oauth_grants h join auth.oauth_clients c on c.id=h.client_id and c.deleted_at is null
 where h.user_id=auth.uid() and h.client_id=p_client and h.organization_id=p_org and h.project_id=p_project and h.revoked_at is null for update of h;
 if not found then raise insufficient_privilege;end if;
 if p_mode='off' then
  delete from private.sphere_portfolio_grants where actor=auth.uid() and client_id=p_client;
  return 'off';
 end if;
 perform 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
 where m.user_id=auth.uid() and m.organization_id=p_org and m.role='system_owner' and m.member_kind='team'
 and m.status='active' and o.status='active' and o.slug='anka-sphere' for share of m,o;
 if not found then raise insufficient_privilege;end if;
 if p_mode is not null then
  if p_mode not in ('read','drafts') or (p_mode='drafts' and not g.can_save) or
   not exists(select from public.projects where id=p_project and organization_id=p_org and archived_at is null)
   then raise insufficient_privilege;end if;
  insert into private.sphere_portfolio_grants(actor,client_id,organization_id,anchor,source_updated,drafts)
   values(auth.uid(),p_client,p_org,p_project,g.updated_at,p_mode='drafts')
   on conflict(actor,client_id) do update set organization_id=excluded.organization_id,anchor=excluded.anchor,
   source_updated=excluded.source_updated,drafts=excluded.drafts,consented_at=clock_timestamp();
  delete from private.sphere_exchange_grants where actor=auth.uid() and client_id=p_client;
 end if;
 select case when drafts and g.can_save then 'drafts' else 'read' end into answer
 from private.sphere_portfolio_grants where actor=auth.uid() and client_id=p_client and
 organization_id=p_org and anchor=p_project and source_updated=g.updated_at;
 return coalesce(answer,'off');
end;$$;
revoke all on function public.sphere_portfolio_access(uuid,uuid,uuid,text) from public,anon,service_role,hybrid_mcp,anka_design_only;
grant execute on function public.sphere_portfolio_access(uuid,uuid,uuid,text) to authenticated;

create function private.sphere_portfolio_scope() returns private.sphere_portfolio_grants
language plpgsql security definer set search_path='' as $$
declare x private.sphere_portfolio_grants;
begin
 if auth.uid() is null or auth.role() is distinct from 'hybrid_mcp' or auth.jwt()->>'client_id' is null then raise insufficient_privilege;end if;
 select a.* into x from private.sphere_portfolio_grants a
 join private.hybrid_oauth_grants g on g.user_id=a.actor and g.client_id=a.client_id and g.organization_id=a.organization_id
  and g.project_id=a.anchor and g.updated_at=a.source_updated and g.revoked_at is null and (not a.drafts or g.can_save)
 join auth.sessions s on s.user_id=g.user_id and s.oauth_client_id=g.client_id and s.id::text=auth.jwt()->>'session_id'
 join auth.oauth_clients c on c.id=g.client_id and c.deleted_at is null
 join public.organizations o on o.id=g.organization_id and o.status='active' and o.slug='anka-sphere'
 join public.organization_memberships m on m.user_id=g.user_id and m.organization_id=o.id
 where a.actor=auth.uid() and a.client_id::text=auth.jwt()->>'client_id' and (s.not_after is null or s.not_after>now())
 and m.member_kind='team' and m.status='active' and m.role='system_owner' for share of g,a,m,o;
 return x;
end;$$;
revoke all on function private.sphere_portfolio_scope() from public,anon,authenticated,service_role,hybrid_mcp,anka_design_only;

create function private.require_sphere_project(p_org uuid,p_project uuid,p_write boolean)
returns void language plpgsql security definer set search_path='' as $$
declare x private.sphere_portfolio_grants:=private.sphere_portfolio_scope();
begin
 if x.actor is null then
  perform private.require_hybrid_oauth_grant(p_org,p_project,p_write);
  return;
 end if;
 if x.organization_id is distinct from p_org or (p_write and not x.drafts) then raise insufficient_privilege; end if;
 perform 1 from public.projects p where p.id=p_project and p.organization_id=p_org and p.archived_at is null
 and private.can_access_project(p.id) for share;
 if not found then raise insufficient_privilege;end if;
end;$$;
revoke all on function private.require_sphere_project(uuid,uuid,boolean) from public,anon,authenticated,service_role,hybrid_mcp,anka_design_only;

-- Only these two existing broker routes use portfolio scope. WordPress keeps
-- the original project check and its own destination-specific grant.
do $$
declare f text; routine regprocedure; anchor text:='private.require_hybrid_oauth_grant(p_org,p_project,';
begin
 foreach routine in array array['public.hybrid_mcp_context(uuid,uuid)'::regprocedure,
 'public.save_hybrid_work_draft(uuid,uuid,text,uuid,uuid,uuid,text,text)'::regprocedure] loop
  f:=pg_get_functiondef(routine);
  if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Unexpected project scope check';end if;
  execute replace(f,anchor,'private.require_sphere_project(p_org,p_project,');
 end loop;
end;$$;

create function public.sphere_portfolio(p_after uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x private.sphere_portfolio_grants:=private.sphere_portfolio_scope(); batch jsonb;
begin
 if x.actor is null then raise insufficient_privilege;end if;
 with eligible as materialized (
   select id,left(name,180) as name from public.projects
   where organization_id=x.organization_id and archived_at is null and (p_after is null or id>p_after)
   and private.can_access_project(id) order by id limit 21 for share
 ), work as (
   select t.project_id,t.id,'project_task' as kind,t.due_date as due,t.status::text as status
    from public.tasks t join eligible e on e.id=t.project_id where t.organization_id=x.organization_id and t.archived_at is null
   union all
   select w.project_id,w.id,'engagement_work_item',w.due_date,w.status::text
    from public.work_items w join eligible e on e.id=w.project_id where w.organization_id=x.organization_id and w.deleted_at is null
 ), counts as (
   select w.project_id,count(*) as open_records,count(*) filter(where coalesce(t.due,w.due)<(now() at time zone 'Asia/Karachi')::date) as overdue,
    min(coalesce(t.due,w.due)) as earliest_due
   from work w left join private.team_work_plan t on t.project_id=w.project_id and t.source_kind=w.kind and t.source_id=w.id
   where lower(w.status) not in ('done','completed','complete','cancelled','canceled','closed','archived','delivered','published','verified')
   group by w.project_id
 ), channels as (
   select distinct on (r.project_id,r.channel) r.project_id,r.channel,r.action,r.revision,r.recorded_at
   from private.sphere_channel_revisions r join eligible e on e.id=r.project_id order by r.project_id,r.channel,r.revision desc
 ), results as (
   select distinct on (r.project_id,r.channel) r.project_id,r.channel,r.recorded_at,left(r.body->>'indicator',120) as indicator,
   left(r.body->>'result',240) as result,left(r.body->>'review',16) as next_review
   from private.sphere_channel_revisions r join eligible e on e.id=r.project_id where r.action='approve'
   order by r.project_id,r.channel,r.revision desc
 )
 select coalesce(jsonb_agg(jsonb_build_object('project_id',e.id,'name',e.name,'open_records',coalesce(c.open_records,0),
  'overdue',coalesce(c.overdue,0),'earliest_due',c.earliest_due,
  'pending_strategies',coalesce((select jsonb_agg(channel order by channel) from channels where project_id=e.id and action='propose'),'[]'),
  'approved_results',coalesce((select jsonb_agg(to_jsonb(r)-'project_id' order by channel) from results r where project_id=e.id),'[]')
 ) order by e.id),'[]') into batch from eligible e left join counts c on c.project_id=e.id;
 return jsonb_build_object('organization_id',x.organization_id,'projects',batch-20,'can_save_drafts',x.drafts,
  'observed_at',now(),'private_chat_included',false,'next_after',case when jsonb_array_length(batch)>20 then batch->19->>'project_id' end,
  'scope','Open task and Work records may overlap. Due dates use Pakistan time. Results are manually reported. No live analytics or publishing authority.');
end;$$;
revoke all on function public.sphere_portfolio(uuid) from public,anon,authenticated,service_role,anka_design_only;
grant execute on function public.sphere_portfolio(uuid) to hybrid_mcp;

do $$declare f text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:='''/rpc/sphere_work_snapshot''';
begin
 if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Unexpected broker route guard';end if;
 execute replace(f,anchor,anchor||',''/rpc/sphere_portfolio''');
end;$$;

create or replace function public.sphere_context_status(p_project uuid) returns text language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or auth.uid() is null or
  not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege;end if;
 return coalesce((select case when not exists(select from auth.sessions s where s.user_id=g.user_id and s.oauth_client_id=g.client_id
  and (s.not_after is null or s.not_after>now())) then 'reconnect'
  when g.can_save and coalesce(a.drafts,true) then 'drafts' else 'read' end
 from private.hybrid_oauth_grants g join public.projects p on p.id=p_project and p.organization_id=g.organization_id and p.archived_at is null
 left join private.sphere_portfolio_grants a on a.actor=g.user_id and a.client_id=g.client_id and a.anchor=g.project_id
 and a.organization_id=g.organization_id and a.source_updated=g.updated_at
 and exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
  where m.user_id=g.user_id and m.organization_id=g.organization_id and m.role='system_owner' and m.status='active' and m.member_kind='team' and o.status='active' and o.slug='anka-sphere')
 where g.user_id=auth.uid() and (g.project_id=p_project or a.actor is not null) and g.revoked_at is null order by g.updated_at desc limit 1),'unselected');
end;$$;
create or replace function public.sphere_work_snapshot(p_org uuid,p_project uuid,p_offset int default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare entries jsonb; strategies jsonb;
begin
 perform private.require_sphere_project(p_org,p_project,false);
 if p_offset is null or p_offset<0 or p_offset>100000 then raise invalid_parameter_value;end if;
 if (private.sphere_portfolio_scope()).actor is null then
 perform 1 from private.sphere_exchange_grants x join private.hybrid_oauth_grants g on g.user_id=x.actor and g.client_id=x.client_id
 join public.organization_memberships m on m.user_id=x.actor and m.organization_id=g.organization_id
 where x.actor=auth.uid() and x.client_id::text=auth.jwt()->>'client_id' and g.organization_id=p_org and g.project_id=p_project
 and x.project_id=p_project and g.updated_at=x.source_updated and x.expires>now() and g.revoked_at is null
 and m.status='active' and m.member_kind='team' and m.role='system_owner' for share of x,m;
 if not found then raise insufficient_privilege;end if;
 end if;
 with work as (
   select 'project_task' as kind,id,title,status::text,due_date as due,assigned_to as assigned from public.tasks
   where project_id=p_project and organization_id=p_org and archived_at is null
   union all
   select 'engagement_work_item',id,title,status::text,due_date,assignee_id from public.work_items
   where project_id=p_project and organization_id=p_org and deleted_at is null
 ), batch as (
   select w.kind,w.id,left(w.title,240) as title,w.status,coalesce(t.due,w.due) as due,
     coalesce(t.assignee,w.assigned) is not null as writer_assigned,d.channel,w.due as original_date,
     b.ready is true and b.approved_version is distinct from b.version_id as copy_review_pending
   from work w left join private.team_work_plan t on t.project_id=p_project and t.source_kind=w.kind and t.source_id=w.id
   left join private.marketing_activity_details d on d.project_id=p_project and d.organization_id=p_org and d.record_kind=w.kind and d.record_id=w.id
   left join private.project_work_briefs b on b.project_id=p_project and b.source_kind=w.kind and b.source_id=w.id
   order by w.kind,w.id limit 51 offset p_offset
 ) select coalesce(jsonb_agg(to_jsonb(batch) order by kind,id),'[]') into entries from batch;
 select coalesce(jsonb_agg(to_jsonb(v) order by v.channel),'[]') into strategies from (
   select distinct on(channel) channel,revision,body,recorded_at from private.sphere_channel_revisions
   where project_id=p_project and action='approve' order by channel,revision desc
 ) v;
 return jsonb_build_object('project_id',p_project,'organization_id',p_org,'observed_at',now(),'private_chat_included',false,
  'scope','Task and Work item fields only. Stage ownership and design review may differ. Results are manual strategy observations.',
  'latest_revisions',(select jsonb_object_agg(channel,revision) from (select channel,max(revision) as revision from private.sphere_channel_revisions where project_id=p_project group by channel) v),
  'entries',entries-50,'next_offset',case when jsonb_array_length(entries)>50 then p_offset+50 end,'approved_strategies',strategies);
end;$$;
revoke all on function public.sphere_work_snapshot(uuid,uuid,int) from public,anon,authenticated,service_role,anka_design_only;
grant execute on function public.sphere_work_snapshot(uuid,uuid,int) to hybrid_mcp;
-- A proposed plan is a review request only. No manager transition, publication or task creation.
create or replace function public.sphere_propose_channel(p_org uuid,p_project uuid,p_channel text,p_revision integer,p_request uuid,p_body jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.sphere_channel_revisions; fp text;
begin
 perform private.require_sphere_project(p_org,p_project,true);
 perform public.sphere_work_snapshot(p_org,p_project,0);
 if p_request is null or p_revision is null or p_channel is null or p_channel not in ('overall','website','seo','content','social','email','paid','reporting')
  or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>24000 or
  p_body-array['objective','activities','indicator','lead','review','result','evidence','cadence']::text[]<>'{}'
  or exists(select from jsonb_each(p_body) where jsonb_typeof(value)<>'string')
  or exists(select from unnest(array['objective','activities','indicator','lead']) k where coalesce(btrim(p_body->>k),'')='') then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text||p_channel,716));
 fp:=encode(sha256(convert_to(jsonb_build_array('connector',auth.uid(),p_project,p_channel,p_revision,p_body)::text,'UTF8')),'hex');
 select * into prior from private.sphere_channel_revisions where request_id=p_request;
 if found then
  if fp<>prior.fingerprint then raise invalid_parameter_value;end if;
 else
  if coalesce((select max(revision) from private.sphere_channel_revisions where project_id=p_project and channel=p_channel),0)<>p_revision then raise serialization_failure;end if;
  insert into private.sphere_channel_revisions(project_id,channel,revision,request_id,actor,action,body,fingerprint)
  values(p_project,p_channel,p_revision+1,p_request,auth.uid(),'propose',p_body,fp);
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'request_id',p_request,'revision',p_revision+1,'status','proposed');
end;$$;
revoke all on function public.sphere_propose_channel(uuid,uuid,text,integer,uuid,jsonb) from public,anon,authenticated,service_role,anka_design_only;
grant execute on function public.sphere_propose_channel(uuid,uuid,text,integer,uuid,jsonb) to hybrid_mcp;

notify pgrst,'reload schema';

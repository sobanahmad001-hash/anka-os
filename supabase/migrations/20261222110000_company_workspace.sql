-- Source records stay in their existing services. No bulk copies or account matching.
create table private.company_sessions(
 sid uuid primary key references auth.sessions(id) on delete cascade,
 actor uuid not null, workspace text not null check(workspace in ('sales','design'))
);
create table private.company_routes(
 deal uuid primary key references public.sales_records(id) on delete restrict,
 destination text not null check(destination in ('diversify','combined')),
 receiver uuid not null, sender uuid not null, brief text not null,
 created_at timestamptz not null default now(), project text, task text, accepted_at timestamptz,
 check((task is null and accepted_at is null) or (task is not null and project is not null and accepted_at is not null))
);
create table private.company_tickets(
 ticket uuid primary key default gen_random_uuid(), sid uuid not null, actor uuid not null,
 source text not null, remote text not null, linked_at timestamptz not null,
 payload_hash text not null, deal uuid, expires timestamptz not null default now()+interval '45 seconds',
 receipt uuid unique, consumed boolean not null default false
);
create index company_tickets_expiry on private.company_tickets(expires);
revoke all on private.company_sessions, private.company_routes, private.company_tickets from public,anon,authenticated;
alter table private.company_sessions enable row level security;
alter table private.company_routes enable row level security;
alter table private.company_tickets enable row level security;

create function private.company_dual(a uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from private.active_team_managers m
 join sales_private.invitations i using(organization_id,user_id) join auth.users u on u.id=m.user_id
 where m.organization_id=private.people_org() and m.user_id=a and i.access_level='manager'
 and u.raw_app_meta_data @> '{"sphere_sales_switch":true,"marketing_manager":true}' and u.raw_app_meta_data->>'workspace_scope' in ('design','sales'))
$$;

create function private.company_active(a uuid,s uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from auth.sessions sess join auth.users u on u.id=sess.user_id
 where u.id=a and sess.id=s and sess.oauth_client_id is null and (sess.not_after is null or sess.not_after>now())
 and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 and (exists(select from public.organization_memberships m where m.organization_id=private.people_org() and m.user_id=a
       and m.member_kind='team' and m.status='active')
   or (u.raw_app_meta_data->>'workspace_scope'='sales' and exists(select from sales_private.invitations i
       where i.user_id=a and i.organization_id=private.people_org() and i.access_level in ('rep','manager')))))
$$;

create or replace function public.sphere_manager_workspace(p_workspace text) returns text
 language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); s uuid:=(auth.jwt()->>'session_id')::uuid;
begin
 if auth.jwt()->>'client_id' is not null or coalesce(auth.role(),'') not in ('anka_design_only','anka_sales_only')
 or not private.company_active(a,s) or not private.company_dual(a)
 or coalesce(p_workspace,'') not in ('sales','design') then raise insufficient_privilege; end if;
 insert into private.company_sessions(sid,actor,workspace) values(s,a,p_workspace)
 on conflict(sid) do update set workspace=excluded.workspace;
 return p_workspace;
end $$;

create or replace function public.hybrid_oauth_token_hook(event jsonb) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare a uuid:=(event#>>'{claims,sub}')::uuid; s uuid:=nullif(event#>>'{claims,session_id}','')::uuid; dest text;
begin
 if event#>>'{claims,app_metadata,workspace_scope}' in ('sales','design') and
    coalesce(event->>'client_id',event#>>'{claims,client_id}') is null and private.company_dual(a) then
   select workspace into dest from private.company_sessions where sid=s and actor=a;
   if dest is not null then
     event=jsonb_set(event,'{claims,app_metadata,workspace_scope}',to_jsonb(dest));
   end if;
 end if;
 if event#>>'{claims,app_metadata,workspace_scope}'='design' then
   if coalesce(event->>'client_id',event#>>'{claims,client_id}') is not null then raise insufficient_privilege;end if;
   return jsonb_set(event,'{claims,role}',to_jsonb('anka_design_only'::text));
 end if;
 return public.hybrid_oauth_token_hook_before_design(event);
end $$;

CREATE OR REPLACE FUNCTION public.hybrid_oauth_api_guard()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=auth.uid(); sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
 dual boolean:=false; selected text;
begin
 if auth.role() in ('anka_design_only','anka_sales_only') and auth.jwt()->>'client_id' is null then
   dual=private.company_dual(a);
   if dual then
     if not private.company_active(a,sid) then raise insufficient_privilege;end if;
     select coalesce((select workspace from private.company_sessions where actor=a and company_sessions.sid=(auth.jwt()->>'session_id')::uuid),
         u.raw_app_meta_data->>'workspace_scope') into selected from auth.users u where u.id=a;
     if current_setting('request.path',true)<>'/rpc/sphere_manager_workspace' and
       auth.role() is distinct from (case when selected='sales' then 'anka_sales_only' else 'anka_design_only' end)
       then raise insufficient_privilege;end if;
   end if;
 end if;
  if auth.role() in ('anka_sales_only','anka_design_only') and auth.jwt()->>'client_id' is null
       and current_setting('request.path',true)='/rpc/sphere_manager_workspace' then return; end if;
  if auth.role()='anka_design_only' and not dual and exists(select from auth.users u where u.id=auth.uid()
     and u.raw_app_meta_data->>'workspace_scope'='sales') then raise insufficient_privilege; end if;
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       coalesce(current_setting('request.path',true),'') not in ('/rpc/company_home','/rpc/company_ticket','/rpc/my_project_design_queues','/rpc/design_card_workspace','/rpc/my_project_work_roles','/rpc/project_role_work',
        '/rpc/marketing_manager_projects','/rpc/project_work_members','/rpc/my_team_queue','/rpc/sphere_delivery','/rpc/sphere_artwork','/rpc/sphere_card_context',
 '/rpc/gsc_settings','/rpc/gsc_bind','/rpc/gsc_import_progress','/rpc/work_figma_settings','/rpc/start_project_figma_authorization','/rpc/set_team_work_plan','/rpc/sphere_plan','/rpc/sphere_production','/rpc/sphere_manager_flow',
        '/rpc/team_work_collaboration','/rpc/sphere_private_draft','/rpc/sphere_handoffs','/rpc/team_work_unread','/rpc/team_marketing_delivery','/rpc/sphere_delivery_evidence',
        '/rpc/sphere_recurrence','/rpc/sphere_channel_review','/rpc/sphere_results','/rpc/sphere_prepare','/rpc/sphere_site_library','/rpc/sphere_email','/rpc/sphere_project_health','/rpc/sphere_reconcile','/rpc/sales_delivery') then
      raise insufficient_privilege;
    end if;
  elsif not dual and auth.uid() is not null and exists(
    select 1 from auth.users u where u.id=auth.uid() and u.raw_app_meta_data->>'workspace_scope'='design'
  ) then
    raise exception 'Refresh your design workspace session' using errcode='42501';
  elsif auth.jwt()->>'client_id' is not null or auth.role()='hybrid_mcp' then
    if auth.role()<>'hybrid_mcp' or coalesce(current_setting('request.path',true),'') not in
      ('/rpc/hybrid_mcp_context','/rpc/sphere_work_snapshot','/rpc/sphere_portfolio','/rpc/sphere_propose_channel','/rpc/save_hybrid_work_draft','/rpc/hybrid_wordpress_draft_scope') then
      raise insufficient_privilege;
    end if;
  end if;
end;
$function$;


create function private.company_link(a uuid,service text) returns private.people_links
language sql stable set search_path='' as $$
 select l from private.people_links l where l.target=a and l.source=service and l.kind='account' and l.remote is not null
 and l.observed>=now()-interval '20 minutes' and l.state->>'status'='active'
 and (service='diversify' or private.people_availability(a) in ('available','away','partial'))
$$;

create function public.company_home() returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); s uuid:=(auth.jwt()->>'session_id')::uuid; admin boolean;
begin
 if auth.jwt()->>'client_id' is not null or not private.company_active(a,s) then raise insufficient_privilege;end if;
 admin=auth.role()='authenticated' and public.sales_admin(private.people_org());
 return jsonb_build_object(
 'admin',admin,
 'hrm',(private.company_link(a,'hrm')).remote is not null,
 'diversify',(private.company_link(a,'diversify')).remote is not null,
 'availability',private.people_availability(a),
 'receivers',case when admin then coalesce((select jsonb_agg(jsonb_build_object('id',r.uid,'name',r.person))
   from private.people_roster() r where (private.company_link(r.uid,'diversify')).remote is not null
   and r.sphere in ('system_owner','operations_admin','contributor','department_manager','executive','project_owner')),'[]') else '[]'::jsonb end,
 'routes',coalesce((select jsonb_agg(jsonb_build_object('deal',d.id,'name',d.name,'to',r.destination,'assigned',r.receiver=a,
   'accepted',r.accepted_at,'brief',r.brief,'project',r.project,'task',r.task) order by r.created_at desc)
 from private.company_routes r join public.sales_records d on d.id=r.deal
 join public.sales_stages st on st.id=d.stage_id and st.outcome='won'
 where d.organization_id=private.people_org() and not d.archived and
 (admin or (r.receiver=a and (private.company_link(a,'diversify')).remote is not null))),'[]'));
end $$;

create function public.company_ticket(p_source text,p_hash text,p_deal uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); s uuid:=(auth.jwt()->>'session_id')::uuid; l private.people_links; token uuid;
begin
 if auth.jwt()->>'client_id' is not null or not private.company_active(a,s)
 or coalesce(p_source,'') not in ('hrm','diversify') or coalesce(p_hash,'')!~'^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
 l=private.company_link(a,p_source);
 if l.remote is null or (p_deal is not null and (p_source<>'diversify' or not exists(
  select from private.company_routes where deal=p_deal and receiver=a and accepted_at is null))) then raise insufficient_privilege;end if;
 delete from private.company_tickets where expires<now();
 if (select count(*) from private.company_tickets where actor=a and not consumed)>60 then raise exception 'Try again shortly';end if;
 insert into private.company_tickets(sid,actor,source,remote,linked_at,payload_hash,deal)
 values(s,a,p_source,l.remote,l.started,p_hash,p_deal) returning ticket into token;
 return token;
end $$;

create function private.company_service(service text) returns boolean language sql stable set search_path='' as $$
 select auth.uid() is null and auth.jwt()->>'client_id' is null and exists (
 select from private.people_connectors where source=service and
 digest=sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-anka-people','UTF8')))
$$;

create function public.company_exchange(p_source text,p_ticket uuid,p_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t private.company_tickets; l private.people_links; note text; stamp uuid;
begin
 if not private.company_service(p_source) then raise insufficient_privilege;end if;
 select * into t from private.company_tickets where ticket=p_ticket and source=p_source and payload_hash=p_hash
  and not consumed and expires>now() for update;
 if not found or not private.company_active(t.actor,t.sid) then raise insufficient_privilege;end if;
 l=private.company_link(t.actor,p_source);
 if l.remote is distinct from t.remote or l.started is distinct from t.linked_at then raise insufficient_privilege;end if;
 if t.deal is not null then
   select r.brief into strict note from private.company_routes r join public.sales_records d on d.id=r.deal
    join public.sales_stages st on st.id=d.stage_id and st.outcome='won'
    where d.organization_id=private.people_org() and not d.archived and r.deal=t.deal and r.receiver=t.actor and r.accepted_at is null;
   stamp=gen_random_uuid();
 end if;
 update private.company_tickets set consumed=true,receipt=stamp,expires=now()+interval '2 minutes' where ticket=p_ticket;
 return jsonb_build_object('remote',t.remote,'deal',t.deal,'brief',note,'receipt',stamp);
end $$;

create function public.company_receipt(p_receipt uuid,p_task text,p_project text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t private.company_tickets;
begin
 if not private.company_service('diversify') then raise insufficient_privilege;end if;
 select * into t from private.company_tickets where receipt=p_receipt and source='diversify' and expires>now() and consumed for update;
 if not found or t.deal is null or p_task is distinct from 'anka-'||t.deal::text or coalesce(p_project,'')!~'^[a-zA-Z0-9_-]{1,80}$'
  then raise insufficient_privilege; end if;
 update private.company_routes set accepted_at=now(),task=p_task,project=p_project where deal=t.deal and receiver=t.actor and accepted_at is null;
 if not found then raise exception 'Refresh the handoff';end if;
 delete from private.company_tickets where ticket=t.ticket;
 return jsonb_build_object('ok',true);
end $$;

revoke all on function private.company_dual(uuid),private.company_active(uuid,uuid),private.company_link(uuid,text),private.company_service(text),
 public.company_home(),public.company_ticket(text,text,uuid),public.company_exchange(text,uuid,text),public.company_receipt(uuid,text,text)
 from public,anon,authenticated,anka_sales_only,anka_design_only;
grant execute on function public.company_home(),public.company_ticket(text,text,uuid) to authenticated,anka_sales_only,anka_design_only;
grant execute on function public.company_exchange(text,uuid,text),public.company_receipt(uuid,text,text) to anon;


create function private.company_sphere_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('sales handoff '||new.deal_id::text,0));
 if exists(select from private.company_routes where deal=new.deal_id and destination='diversify') then
  raise exception 'This deal belongs to engineering';end if;
 return new;
end $$;
create trigger company_sphere_guard before insert on public.sales_handoffs for each row execute function private.company_sphere_guard();
revoke all on function private.company_sphere_guard() from public,anon,authenticated;

create function public.company_route(p_deal uuid,p_destination text,p_receiver uuid,p_brief text,p_sphere jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); h public.sales_handoffs; r private.company_routes;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or not private.company_active(a,(auth.jwt()->>'session_id')::uuid)
  or not coalesce(public.sales_admin(private.people_org()),false) or coalesce(p_destination,'') not in ('diversify','combined')
  or length(trim(coalesce(p_brief,''))) not between 1 and 3000 then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended('sales handoff '||p_deal::text,0));
 perform from public.sales_records d join public.sales_stages st on st.id=d.stage_id and st.outcome='won'
  where d.id=p_deal and d.kind='deal' and not d.archived and d.organization_id=private.people_org() for update of d;
 if not found then raise exception 'An active won deal is required';end if;
 select * into r from private.company_routes where deal=p_deal;
 if found then
   if r.destination<>p_destination or r.receiver is distinct from p_receiver or r.brief<>p_brief then raise exception 'Routing already confirmed';end if;
   return jsonb_build_object('saved',true);
 end if;
 if (private.company_link(p_receiver,'diversify')).remote is null or not exists(select from public.organization_memberships
   where user_id=p_receiver and organization_id=private.people_org() and member_kind='team' and status='active')
   then raise exception 'A verified engineering owner is required'; end if;
 if exists(select from public.sales_handoffs where deal_id=p_deal) then raise exception 'Review the existing Sphere handoff'; end if;
 if p_destination='combined' then
   h=public.sales_handoff(p_deal,nullif(p_sphere->>'existing_client','')::uuid,nullif(p_sphere->>'existing_project','')::uuid,
     p_sphere->>'client_name',p_sphere->>'project_name',p_sphere->>'handoff_brief');
 end if;
 insert into private.company_routes(deal,destination,receiver,sender,brief) values(p_deal,p_destination,p_receiver,a,p_brief);
 return jsonb_build_object('saved',true,'project',h.project_id);
end $$;
revoke all on function public.company_route(uuid,text,uuid,text,jsonb) from public,anon;
grant execute on function public.company_route(uuid,text,uuid,text,jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sales_work_board(org uuid, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); access_name text=public.sales_role($1); manager boolean=access_name in ('admin','manager'); result jsonb;
begin
 if actor is null or coalesce(access_name,'') not in ('rep','manager','admin') then raise exception 'Sales access required';end if;
 with numbers as materialized (
 select sales_private.call_number(details->>'phone') num,count(*) n from public.sales_records where organization_id=$1 and kind='contact' and not archived group by 1
 ), blocked as materialized (
 select sales_private.sales_keys(details) k from public.sales_records where organization_id=$1 and kind='contact' and sales_private.prospect_blocked(details-'unsubscribed')
 union all select match_keys from sales_private.prospects where org_id=$1 and (state='blocked' or sales_private.prospect_blocked(person-'unsubscribed'))
 ), checked as materialized (
 select r.*,sales_private.sales_declined(r.id) is_declined,sales_private.sales_keys(r.details) contact_keys from public.sales_records r where r.organization_id=$1 and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target)
 ), rows as (
 select r.id,r.name,r.owner_id,r.details,r.updated_at,
 (select jsonb_build_object('state',i.state,'report',i.report,'ai_state',i.ai_state,'hunter',i.hunter_result,'checked',i.finished)
 from sales_private.intel i where i.org=$1 and (i.subject=r.id or i.subject in (select pr.id from sales_private.prospects pr where pr.org_id=r.organization_id and pr.contact_id=r.id)) and i.fingerprint=sales_private.intel_key(r.details) order by i.pool,i.finished desc limit 1) intel,
 (select jsonb_build_object('state',p.state,'site',p.source,'checked',p.finished,'pitch',p.report->'pitch','reason',p.report->>'reason','owner',p.report->'owner','matched',coalesce(jsonb_array_length(p.report->'pages'),0)>0)
 from sales_private.preparation p where p.contact=r.id) preparation,
 (select jsonb_agg(jsonb_build_object('id',a.id,'summary',a.summary,'time',a.occurred_at)) from public.sales_activities a
 where a.record_id=r.id and a.author_id=actor and a.kind='Call' and a.details->>'source' in ('CallHippo','Telnyx') and not (a.details?'rep_outcome') and a.occurred_at>now()-interval '24 hours') provider_calls,
 (select jsonb_agg(z) from (select a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 3) z) history,
 case when sales_private.sales_stopped($1,r.id,r.details,'phone') or exists(select from blocked where k && r.contact_keys) then 'Phone restricted'
 when r.is_declined then 'Declined'
 when sales_private.call_number(r.details->>'phone')=r.details->>'wrong_number_reported' then 'Wrong number'
 when n.num is null then 'Check number' when n.n>1 then 'Shared number' end blocker,
 r.is_declined declined,sales_private.sales_stopped($1,r.id,r.details,'email') email_stop,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id order by occurred_at desc limit 1) last_touch,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id and a.kind='Email' and a.details->>'direction'='in' and not exists(select from public.sales_activities b where b.record_id=r.id and b.kind='Email' and b.occurred_at>a.occurred_at) order by occurred_at desc limit 1) reply,
 coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,
 'category',case when t.work_type='task' then sales_private.sales_category(sales_private.business_outcome(a.details)) else t.work_type end) order by t.due_at)
 from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id where t.record_id=r.id and t.completed_at is null),'[]') tasks,
 coalesce((select jsonb_agg(to_jsonb(m) order by m.starts desc) from sales_private.sales_meetings m where m.contact=r.id),'[]') meetings
 from checked r left join numbers n on n.num=sales_private.call_number(r.details->>'phone')
 where r.organization_id=$1 and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target))
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(rows)),'[]')) into result from rows;
 if target is not null then return result;end if;
 return result||jsonb_build_object(
 'review_access',case when manager then (access_name='manager' or public.has_organization_role($1,array['system_owner'])) else false end,
 'activity_totals',case when manager then (select jsonb_agg(s) from (
 select a.author_id id, count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')) dialed,
 count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')
  and a.details->>'source' in ('CallHippo','Telnyx') and a.details->>'outcome'='completed' and a.details->>'duration_seconds' ~ '^[1-9][0-9]*$') connected,
 count(distinct a.record_id) filter(where sales_private.business_outcome(a.details)='Interested') interested
 from public.sales_activities a join public.sales_records r on a.record_id=r.id and r.organization_id=$1
 where r.kind='contact' and not r.archived group by a.author_id) s) end,
 'intelligence',case when manager then (select jsonb_build_object(
  'total',count(*),'pending',count(*) filter(where i.state in ('queued','sent','running')),
  'missing',count(*) filter(where i.state='missing'),'blocked',count(*) filter(where i.state='blocked'),
  'matched',count(i.report->>'site'),'ready',count(*) filter(where i.state='ready'),
  'failed',count(*) filter(where i.state='failed'),'review',count(*) filter(where i.state='review'),
  'ai',count(i.report#>>'{pitch,ai,opener}'),'ai_micro',coalesce(sum(coalesce(a.actual,a.reserved)),0),
  'ai_unsettled',count(*) filter(where a.id is not null and a.actual is null),
  'hunter',sum(i.hunter_half)*0.5,'verified',count(*) filter(where i.hunter_result='valid' or i.report#>>'{companyEmail,verified}'='true' or i.report#>>'{ownerEmail,verified}'='true'),
  'ai_limit',b.max_micro,'hunter_limit',b.max_half*0.5,'created',b.created,
  'recordings',(select count(*) from public.sales_call_recordings cr join public.sales_activities ca on ca.id=cr.activity_id join public.sales_records rr on rr.id=ca.record_id where rr.organization_id=$1),
  'recaps',(select count(*) from public.sales_call_recordings cr join public.sales_activities ca on ca.id=cr.activity_id join public.sales_records rr on rr.id=ca.record_id where rr.organization_id=$1 and cr.analysis is not null))
  from sales_private.intel_batch b join sales_private.intel i on i.budget=b.id left join public.sales_research_runs a on a.id=i.ai_run
  where b.org=$1 group by b.id order by b.created desc limit 1) end,
 'alerts',(select jsonb_agg(z) from (select n.id,n.title,n.body,n.action_url,n.created_at from public.notifications n where n.organization_id=$1 and n.user_id=actor and n.archived_at is null and n.read_at is null and n.entity_type in ('sales_task','sales_late','sales_due','sales_meeting','sales_acceptance','sales_inquiry','sales_kickoff') and (manager or exists(select from public.sales_records r where r.id::text=split_part(n.action_url,'record=',2) and r.owner_id=actor and not r.archived and r.organization_id=$1)) order by n.created_at desc limit 50) z),
 'funnel',case when manager then (select jsonb_agg(z) from (select coalesce(nullif(trim(r.details->>'source'),''),r.details->>'acquisition_source','Unspecified') source,
 count(*) contacts,count(*) filter(where r.owner_id is not null) assigned,count(*) filter(where exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready') or exists(select from sales_private.intel i where i.org=r.organization_id and i.state='ready' and i.fingerprint=sales_private.intel_key(r.details) and (i.subject=r.id or i.subject in(select pr.id from sales_private.prospects pr where pr.contact_id=r.id)))) prepared,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and sales_private.business_outcome(a.details)='Interested')) interested,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing'))) attempted,
 count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing') and a.details->>'outcome'='completed' and (a.details->>'duration_seconds')~'^[1-9][0-9]*$')) connected,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.accepted_at is not null)) accepted,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.invite='confirmed' and nullif(m.link,'') is not null and m.state<>'cancelled')) confirmed,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.state='held')) held,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.deal is not null)) qualified,
 count(*) filter(where exists(select from sales_private.sales_meetings m join public.sales_records d on d.id=m.deal join public.sales_stages s on s.id=d.stage_id where m.contact=r.id and s.outcome='won' and not d.archived)) won,
 count(*) filter(where exists(select from sales_private.sales_meetings m join sales_private.delivery_intake i on i.deal=m.deal where m.contact=r.id and i.accepted_at is not null)) delivery
 from public.sales_records r where r.organization_id=$1 and r.kind='contact' and not r.archived group by 1) z) end,
 'closers',(select jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(trim(p.full_name),''),u.email))) from auth.users u left join public.profiles p on p.id=u.id
 where u.id in (select user_id from sales_private.invitations where organization_id=$1 union select user_id from public.organization_memberships where organization_id=$1)
 and sales_private.callhippo_role($1,u.id) in ('manager','admin')),
 'agents',case when manager then (select jsonb_agg(to_jsonb(a)||jsonb_build_object('territory',(select concat_ws(' · ',p.sector,p.city) from sales_private.acquisition_policies p where p.org_id=$1 and p.agent_id=a.id and p.enabled),'mapped',exists(select from sales_private.callhippo_agents ca where ca.organization_id=$1 and ca.user_id=a.id))) from sales_private.contact_agents($1) a) end,
 'exceptions',case when manager then (select jsonb_agg(z) from (select x.call_sid,x.received_at,x.outcome,x.pending_event->>'callType' direction,x.pending_event->>'status' status,
 v.evidence, x.processing_version=1 and x.pending_event is not null and exists(select from sales_private.callhippo_attempts ca where ca.organization_id=sales_work_board.org and ca.call_sid=x.call_sid) bound
 from public.sales_callhippo_receipts x left join sales_private.receipt_review v on v.org=x.organization_id and v.sid=x.call_sid where x.organization_id=sales_work_board.org and x.activity_id is null order by v.reviewed_at nulls first,x.received_at desc limit 100) z) end,
 'calls',case when manager then (select jsonb_agg(to_jsonb(s)) from (select outcome, count(*) total,max(received_at) latest,
 count(*) filter(where processing_version=1 and pending_event->>'email' is null) missing_email,
 count(*) filter(where received_at<now()-interval '1 hour') aged from public.sales_callhippo_receipts where organization_id=$1 and activity_id is null group by outcome) s) end,
 'stock',case when manager then (select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from sales_private.prospects where org_id=$1 group by state) s) end,
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'stage',s.name,'state',s.outcome,'amount',d.details->>'amount','currency',d.details->>'currency','origin',d.details->>'originating_rep','owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'accepted',coalesce((select cr.accepted_at is not null and (cr.destination='diversify' or exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null)) from private.company_routes cr where cr.deal=d.id),exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null)),'handed',(exists(select from public.sales_handoffs h where h.deal_id=d.id) or exists(select from private.company_routes cr where cr.deal=d.id)))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=$1 and d.kind='deal' and not d.archived) end);
end $function$;
notify pgrst, 'reload schema';

set local lock_timeout='5s';

-- sphere_recurrence
-- Explicit, finite renewals of an existing Sphere task plan. The approved
-- source receipt is immutable. No customer, destination, release, generation,
-- or external send is authorized by a recurrence. Nothing is enrolled on install.


create table private.sphere_repeats(
 id uuid primary key, project_id uuid not null references public.projects(id) on delete cascade,
 template uuid not null, approved_by uuid not null references auth.users(id),
 cadence text not null check(cadence in ('weekly','monthly','period')),
 zone text not null, anchor date not null, next_day date not null, period_days integer not null,
 remaining integer not null check(remaining between 0 and 24), sequence_number integer not null default 0,
 status text not null check(status in ('active','paused','attention','completed','cancelled')),
 revision integer not null default 1, event text, changed_at timestamptz not null default clock_timestamp(),
 foreign key(project_id,template) references private.sphere_plan_receipts(project_id,request_id) on delete cascade
);
create unique index sphere_repeat_template on private.sphere_repeats(template) where status not in ('cancelled','completed');
create index sphere_repeat_due on private.sphere_repeats(next_day) where status='active';
create table private.sphere_repeat_history(
 id uuid primary key default gen_random_uuid(), schedule uuid not null references private.sphere_repeats(id) on delete cascade,
 event text not null, cycle date, actor uuid, receipt uuid, note text, arguments jsonb,
 occurred_at timestamptz not null default clock_timestamp()
);
create unique index sphere_repeat_once on private.sphere_repeat_history(schedule,cycle) where receipt is not null;
create unique index sphere_repeat_receipt on private.sphere_repeat_history(receipt) where receipt is not null;
create index sphere_repeat_latest on private.sphere_repeat_history(schedule,occurred_at desc);
create table private.sphere_repeat_heartbeat(singleton boolean primary key check(singleton), checked_at timestamptz not null);
alter table private.sphere_repeats enable row level security;
alter table private.sphere_repeat_history enable row level security;
alter table private.sphere_repeat_heartbeat enable row level security;
revoke all on private.sphere_repeats,private.sphere_repeat_history,private.sphere_repeat_heartbeat
 from public,anon,authenticated,service_role,anka_design_only;

-- Compute the nth cycle from the initial anchor, avoiding February date drift.
create function private.sphere_cycle(s private.sphere_repeats,n integer) returns date
language sql immutable strict set search_path='' as $$
 select case s.cadence when 'monthly' then (s.anchor+make_interval(months=>n))::date
    when 'weekly' then s.anchor+7*n else s.anchor+s.period_days*n end;
$$;

-- The scheduler accepts only an existing plan, active scope, unchanged source
-- ownership and an explicit manager delegation. It never creates service access.
create function private.sphere_repeat_check(s private.sphere_repeats)
returns uuid language plpgsql set search_path='' as $$
declare
 p public.projects; entry private.sphere_plan_receipts; source record;
 engagement uuid; scope_service uuid; item jsonb; count_items integer:=0;
begin
 select * into p from public.projects where id=s.project_id and status='active' and archived_at is null for update;
 if not found then raise exception 'Project is inactive.'; end if;
 perform 1 from private.active_team_managers g join public.project_manager_bindings b using(organization_id,user_id)
 join auth.users u on u.id=g.user_id
 where g.organization_id=p.organization_id and g.user_id=s.approved_by and b.project_id=p.id and b.status='active'
   and to_jsonb(u)->>'deleted_at' is null and coalesce((to_jsonb(u)->>'banned_until')::timestamptz<=clock_timestamp(),true)
   for share;
 if not found then raise exception 'Delegating manager access changed. Review the schedule.';end if;
 select * into strict entry from private.sphere_plan_receipts r where r.request_id=s.template and r.project_id=p.id;
 if entry.input->>'timezone' is distinct from s.zone or (p.engagement_type='retainer') is distinct from (entry.period_start is not null)
 then raise exception 'Plan type or timezone changed.';end if;
 if p.engagement_type='internal' then
   if p.client_id is not null or exists(select from public.engagements e where e.project_id=p.id)
     then raise exception 'Internal project binding changed.';end if;
 else
   select e.id into strict engagement from public.engagements e
     join public.agency_clients a on a.id=e.client_id and a.organization_id=e.organization_id
     join public.clients c on c.id=a.canonical_client_id and c.organization_id=a.organization_id
     join public.brands b on b.id=e.brand_id and b.client_id=a.id and b.organization_id=e.organization_id
     where e.project_id=p.id and e.organization_id=p.organization_id and e.status='active' and e.engagement_type=p.engagement_type
       and a.canonical_client_id=p.client_id and b.status='active' and a.status in ('active','prospect')
       and c.status in ('active','lead') for share of e,a,b,c;
 end if;
 for source in select i.*,a.assignee,a.due,a.priority from private.sphere_plan_items i
    join private.team_work_plan a using(project_id,source_kind,source_id)
    join public.tasks t on t.project_id=i.project_id and t.id=i.source_id and t.organization_id=p.organization_id
      and t.archived_at is null and t.status<>'cancelled' and t.assigned_to is not distinct from a.assignee
    where i.project_id=p.id and i.request_id=entry.request_id and i.source_kind='project_task'
    order by i.position for share of a,t
 loop
   item:=entry.input->'items'->source.position;
   if exists(select from auth.users u where u.id in (source.review_owner,source.assignee)
       and (to_jsonb(u)->>'deleted_at' is not null or (to_jsonb(u)->>'banned_until')::timestamptz>clock_timestamp()))
      or source.assignee is distinct from nullif(item->>'assignee','')::uuid or source.due is distinct from (item->>'due')::date
      or source.priority is distinct from coalesce(item->>'priority','normal')
      or (source.assignee is not null and not exists(select from private.team_copy_owners(p.organization_id,p.id) w where w.id=source.assignee))
      or not private.bound_marketing_manager(p.organization_id,p.id,source.review_owner)
      then raise exception 'Assignment, deadline or reviewer changed. Review the source work.';end if;
   select sc.service_id into scope_service from public.project_service_scopes sc
     join public.service_catalog c on c.organization_id=sc.organization_id and c.id=sc.service_id and c.is_active
     where sc.id=source.service_scope_id and sc.organization_id=p.organization_id and sc.project_id=p.id and sc.status='active'
     for share of sc,c;
   if not found or not exists(select from private.sphere_services(p.organization_id) c
       where c.code=item->>'service' and c.service_id=scope_service and c.item_type=source.item_type)
       then raise exception 'Restore the active service scope before renewing.'; end if;
   -- Never duplicate service work owned by a native recurring work-item plan.
   if to_regclass('public.recurring_work_plans') is not null then
     if exists(select from public.recurring_work_plans n where n.project_id=p.id and n.organization_id=p.organization_id
       and n.service_id=scope_service and n.status='active') then raise exception 'An active engagement schedule already covers this service.';end if;
   end if;
   if engagement is not null and source.item_type='activity' and not exists(
     select from private.marketing_activity_details d where d.organization_id=p.organization_id and d.project_id=p.id
       and d.record_kind='project_task' and d.record_id=source.source_id and d.engagement_id=engagement and d.channel=source.channel)
     then raise exception 'Calendar source changed. Review the activity.';end if;
   count_items:=count_items+1;
 end loop;
 if count_items=0 or count_items is distinct from (select count(*) from jsonb_array_elements(entry.input->'items') x where x->>'type' in ('activity','task')) then
   raise exception 'Use a saved task and activity plan with all original assignments. Page inventory cannot be cloned.';end if;
 return engagement;
end;$$;

-- Reuse the original service, task, calendar, dependency, review and handoff
-- records. The service role supplies no user token; N1 validates created_by.
create function private.sphere_repeat_generate(s private.sphere_repeats)
returns uuid language plpgsql set search_path='' as $$
declare
 org uuid; engagement uuid; entry private.sphere_plan_receipts; output jsonb; items jsonb:='[]'; links jsonb:='[]';
 first_day date; last_day date; due date; event_day date; item jsonb; source private.sphere_plan_items;
 placement jsonb:='{}'; parent_position integer; receipt uuid:=gen_random_uuid(); task uuid; prior uuid; existing uuid; owner_id uuid; priority text;
begin
 engagement:=private.sphere_repeat_check(s);
 select h.receipt into existing from private.sphere_repeat_history h where h.schedule=s.id and h.cycle=s.next_day and h.receipt is not null;
 if found then return existing;end if;
 select organization_id into strict org from public.projects where id=s.project_id;
 select * into strict entry from private.sphere_plan_receipts where project_id=s.project_id and request_id=s.template;
 select coalesce(entry.period_start,min((x->>'due')::date)) into first_day from jsonb_array_elements(entry.input->'items') x where x->>'type'<>'page';
 last_day:=private.sphere_cycle(s,s.sequence_number+1)-1;
 if entry.period_start is not null and exists(select from private.sphere_plan_receipts r
   where r.project_id=s.project_id and r.period_start<=last_day and r.period_end>=s.next_day) then
   raise exception 'This period already has work. Check the saved plan and skip this cycle.';end if;
 -- Only explicitly scoped planning fields transfer. No tracking, creative IDs,
 -- finished copy, credentials, approvals, publication times or delivery states.
 output:=jsonb_build_object('timezone',s.zone,'objectives',entry.input->'objectives',
   'exclusions',entry.input->'exclusions','services',(entry.input->'services')-'website');
 if entry.period_start is not null then
   output:=output||jsonb_build_object('period_start',s.next_day,'period_end',last_day,'renewal','manual');
 end if;
 insert into private.sphere_plan_receipts(request_id,project_id,actor,input,result,period_start,period_end)
 values(receipt,s.project_id,s.approved_by,output,'{}',
     case when entry.period_start is not null then s.next_day end,case when entry.period_start is not null then last_day end);
 for source in select * from private.sphere_plan_items where project_id=s.project_id and request_id=s.template and source_kind='project_task' order by position loop
   item:=entry.input->'items'->source.position;
   due:=least(s.next_day+((item->>'due')::date-first_day),last_day);
   event_day:=least(s.next_day+(coalesce((item->>'event_date')::date,(item->>'due')::date)-first_day),last_day);
   priority:=coalesce(item->>'priority','normal'); owner_id:=nullif(item->>'assignee','')::uuid;
   task:=gen_random_uuid();
   parent_position:=(placement->>(source.depends_id::text))::integer;
   prior:=case when source.depends_kind='page' then source.depends_id else (links->parent_position->>'id')::uuid end;
   if source.depends_id is not null and prior is null then raise exception 'Missing task prerequisite.';end if;
   insert into public.tasks(id,organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status,due_date,description,priority)
   values(task,org,s.project_id,s.approved_by,s.approved_by,case when source.item_type='activity' then 'marketing' else 'content' end,
    owner_id,trim(item->>'title'),'ready',event_day,source.brief,case when priority='normal' then 'medium' else priority end);
   if source.item_type='activity' and engagement is not null then
     insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel,draft_deadline)
       values(org,s.project_id,engagement,'project_task',task,'team:'||task,source.channel,due);
   end if;
   if prior is not null and source.depends_kind='project_task' then
     insert into public.task_dependencies(organization_id,project_id,task_id,depends_on_task_id,created_by)
     values(org,s.project_id,task,prior,s.approved_by);
   end if;
   insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,
     brief,needs_design,review_owner,channel,depends_kind,depends_id)
   values(s.project_id,'project_task',task,source.item_type,receipt,jsonb_array_length(links),source.service_scope_id,
     source.brief,source.needs_design,source.review_owner,source.channel,source.depends_kind,prior);
   insert into private.team_work_plan(project_id,source_kind,source_id,assignee,due,priority)
     values(s.project_id,'project_task',task,owner_id,due,priority);
   items:=items||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('service',item->>'service','title',item->>'title',
     'type',source.item_type,'due',due,'event_date',case when source.item_type='activity' then event_day end,'channel',source.channel,
     'priority',priority,'assignee',owner_id,'review_owner',source.review_owner,'brief',source.brief,'needs_design',source.needs_design,
     'depends_on',parent_position)));
   placement:=placement||jsonb_build_object(source.source_id::text,jsonb_array_length(links));
   links:=links||jsonb_build_array(jsonb_build_object('kind','project_task','id',task,'title',item->>'title','type',source.item_type));
 end loop;
 update private.sphere_plan_receipts set input=output||jsonb_build_object('items',items),result=jsonb_build_object(
   'request_id',receipt,'project_id',s.project_id,'items',links,'services',(entry.result->'services')-'website','schedule',s.id)
   where request_id=receipt;
 return receipt;
end;$$;

-- A missing runner remains visible via a heartbeat check in the list RPC.
-- Cap each transaction and isolate failures per project. Never silently create
-- a backlog of missed work or retry an expired authorization.
create function private.sphere_recurrence_tick() returns integer language plpgsql security definer set search_path='' as $$
declare s private.sphere_repeats; generated uuid; count_done integer:=0; problem text;
begin
 if current_setting('role',true) is distinct from 'service_role' or auth.uid() is not null then raise insufficient_privilege;end if;
 for s in select * from private.sphere_repeats r where r.status='active'
    and r.next_day<=(clock_timestamp() at time zone r.zone)::date
    order by r.next_day,r.id limit 20 for update skip locked loop
   begin
     if (clock_timestamp() at time zone s.zone)::date>s.next_day then
       raise exception 'Missed start date. Review and skip the expired cycle before resuming.';
     end if;
     generated:=private.sphere_repeat_generate(s);
     insert into private.sphere_repeat_history(schedule,event,cycle,receipt) values(s.id,'created',s.next_day,generated);
     update private.sphere_repeats set remaining=remaining-1,sequence_number=sequence_number+1,
       status=case when remaining=1 then 'completed' else 'active' end,
       next_day=private.sphere_cycle(s,s.sequence_number+1),revision=revision+1,event=null,changed_at=clock_timestamp() where id=s.id;
     count_done:=count_done+1;
   exception when others then
     problem:=case when sqlstate='P0001' and sqlerrm like any(array['Project is inactive.%','Delegating manager access changed.%',
       'Plan type or timezone changed.%','Internal project binding changed.%','Assignment, deadline or reviewer changed.%',
       'Restore the active service scope%','An active engagement schedule%','Calendar source changed.%','Use a saved task%',
       'This period already has work.%','Missing task prerequisite.%','Missed start date.%']) then sqlerrm
       else 'Check manager, service, client and task eligibility before retrying ('||sqlstate||').' end;
     update private.sphere_repeats set status='attention',revision=revision+1,event=problem,changed_at=clock_timestamp() where id=s.id;
     insert into private.sphere_repeat_history(schedule,event,cycle,note) values(s.id,'blocked',s.next_day,problem);
   end;
 end loop;
 insert into private.sphere_repeat_heartbeat(singleton,checked_at) values(true,clock_timestamp())
 on conflict(singleton) do update set checked_at=excluded.checked_at;
 return count_done;
end;$$;
revoke all on function private.sphere_cycle(private.sphere_repeats,integer),private.sphere_repeat_check(private.sphere_repeats),
 private.sphere_repeat_generate(private.sphere_repeats),private.sphere_recurrence_tick() from public,anon,authenticated,anka_design_only,service_role;
grant execute on function private.sphere_recurrence_tick() to service_role;

create function public.sphere_recurrence(p_project uuid,p_action text default 'list',p_input jsonb default '{}',p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); p public.projects; s private.sphere_repeats; entry private.sphere_plan_receipts;
 previous private.sphere_repeat_history; today date; source_start date; source_end date; zone_name text;
 last_tick timestamptz; target uuid; cycle_day date; quantity integer;
begin
 if auth.role() is distinct from 'anka_design_only' or actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select * into p from public.projects where id=p_project and archived_at is null;
 if not found or not private.bound_marketing_manager(p.organization_id,p_project,actor) then raise insufficient_privilege;end if;
 if p_action='list' then
   select checked_at into last_tick from private.sphere_repeat_heartbeat where singleton;
   return jsonb_build_object('last_tick',last_tick,'offline',last_tick is null or last_tick<clock_timestamp()-interval '40 minutes',
    'templates',coalesce((select jsonb_agg(jsonb_build_object('id',r.request_id,'zone',r.input->>'timezone',
      'objective',r.input->>'objectives','period_start',r.period_start,'period_end',r.period_end,
      'earliest',greatest((clock_timestamp() at time zone (r.input->>'timezone'))::date,
         coalesce(r.period_end,(select max(coalesce((x->>'event_date')::date,(x->>'due')::date)) from jsonb_array_elements(r.input->'items') x where x->>'type'<>'page'))+1),
      'items',(select jsonb_agg(jsonb_build_object('title',x->>'title','due',x->>'due',
       'owner',coalesce(w.name,'Manager to assign'),'activity',x->>'event_date') order by ord)
       from jsonb_array_elements(r.input->'items') with ordinality v(x,ord)
       left join private.team_copy_owners(p.organization_id,p_project) w on w.id=nullif(x->>'assignee','')::uuid where x->>'type'<>'page'))
      order by r.created_at desc) from private.sphere_plan_receipts r where r.project_id=p_project
      and jsonb_array_length(r.input->'items')>0 and not (r.result?'schedule')
      and exists(select from private.sphere_plan_items i where i.request_id=r.request_id and i.item_type in ('task','activity'))
      and not exists(select from private.sphere_repeats j where j.template=r.request_id and j.status not in ('completed','cancelled'))),'[]'),
    'schedules',coalesce((select jsonb_agg(jsonb_build_object(
       'id',j.id,'title',r.input->'items'->0->>'title','size',jsonb_array_length(r.input->'items'),
       'cadence',j.cadence,'zone',j.zone,'next_day',j.next_day,'remaining',j.remaining,'revision',j.revision,
       'status',j.status,'alert',coalesce(j.event,case
         when j.status='active' and j.next_day::timestamp at time zone j.zone<clock_timestamp()-interval '40 minutes' then 'Scheduled work is late. Check the runner.'
         when j.status='completed' then 'Renewal decision due.' end),
       'expired',j.next_day<(clock_timestamp() at time zone j.zone)::date,
       'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.occurred_at desc),'[]') from (
         select a.event,a.cycle,a.receipt,a.note,a.occurred_at from private.sphere_repeat_history a
          where a.schedule=j.id order by a.occurred_at desc limit 8) h))
      order by j.changed_at desc) from private.sphere_repeats j join private.sphere_plan_receipts r on r.request_id=j.template
       where j.project_id=p_project and j.status<>'cancelled'),'[]'));
 end if;
 if p_action is null or p_action not in ('enable','pause','resume','skip','cancel','renew') or p_request is null
   or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>2048 then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,9281));
 select * into previous from private.sphere_repeat_history h where h.id=p_request;
 if found then
   if previous.actor is distinct from actor or previous.event<>p_action or previous.arguments is distinct from p_input
     or not exists(select from private.sphere_repeats j where j.id=previous.schedule and j.project_id=p_project)
     then raise exception 'Conflicting schedule request.' using errcode='23505';end if;
   return jsonb_build_object('id',previous.schedule,'event',previous.event);
 end if;
 if p_action in ('enable','renew') then
   quantity:=(p_input->>'cycles')::integer;
   if quantity is null or quantity not between 1 and 24 or p_input->'consent' is distinct from 'true'::jsonb then
     raise exception 'Confirm a limit of 1 to 24 cycles.';end if;
 end if;
 if p_action='enable' then
   select * into strict entry from private.sphere_plan_receipts r where r.project_id=p_project
     and r.request_id=(p_input->>'template')::uuid and not (r.result?'schedule');
   select min((x->>'due')::date),max(coalesce((x->>'event_date')::date,(x->>'due')::date)) into source_start,source_end
     from jsonb_array_elements(entry.input->'items') x where x->>'type'<>'page';
   zone_name:=entry.input->>'timezone';
   today:=(clock_timestamp() at time zone zone_name)::date;
   s.template:=entry.request_id; s.id:=gen_random_uuid(); s.approved_by:=actor; s.project_id:=p_project;
   s.zone:=zone_name; s.remaining:=quantity; s.sequence_number:=0;
   s.period_days:=coalesce(entry.period_end-entry.period_start+1,source_end-source_start+1);
   s.anchor:=(p_input->>'first')::date; s.next_day:=s.anchor;
   s.cadence:=case when entry.period_start is null then p_input->>'cadence'
     when extract(day from entry.period_start)=1 and entry.period_end=(entry.period_start+interval '1 month - 1 day')::date then 'monthly'
     else 'period' end;
   if s.anchor is null or not isfinite(s.anchor) or s.anchor>today+3660 or s.anchor<today or s.anchor<=coalesce(entry.period_end,source_end)
     or s.cadence is null or (entry.period_start is null and s.cadence not in ('weekly','monthly'))
     or (entry.period_start is not null and s.anchor<>entry.period_end+1)
     or (s.cadence='weekly' and s.period_days>7) or (s.cadence='monthly' and s.period_days>31)
     then raise exception 'Choose a future cycle after the original work, long enough for the assignments. Retainers must continue the last period.';end if;
   perform private.sphere_repeat_check(s);
   if entry.period_start is not null and (exists(select from private.sphere_repeats r where r.project_id=p_project and r.status in ('active','paused','attention'))
       or exists(select from private.sphere_plan_receipts r where r.project_id=p_project and r.period_end>entry.period_end)) then
     raise exception 'Open the latest retainer period or its current schedule.';end if;
   if exists(select from private.sphere_repeat_history h join private.sphere_repeats r on r.id=h.schedule
     where r.template=s.template and h.receipt is not null and h.cycle>=s.anchor)
     then raise exception 'Choose a start after the last generated cycle.';end if;
   insert into private.sphere_repeats(id,project_id,template,approved_by,cadence,zone,anchor,next_day,period_days,remaining,status)
    values(s.id,p_project,s.template,actor,s.cadence,s.zone,s.anchor,s.next_day,s.period_days,quantity,'active');
   cycle_day:=s.next_day;
 else
   target:=(p_input->>'id')::uuid;
   select * into strict s from private.sphere_repeats j where j.project_id=p_project and j.id=target for update;
   if s.revision is distinct from (p_input->>'revision')::integer then raise exception 'Schedule changed. Refresh first.' using errcode='40001'; end if;
   cycle_day:=s.next_day;today:=(clock_timestamp() at time zone s.zone)::date;
   if p_action='pause' and s.status='active' then s.status:='paused';
   elsif p_action='cancel' and s.status<>'cancelled' then s.status:='cancelled';
   elsif p_action='skip' and s.status in ('paused','attention','active') then
     s.sequence_number:=s.sequence_number+1; s.remaining:=s.remaining-1;
     s.next_day:=private.sphere_cycle(s,s.sequence_number);
     s.status:=case when s.remaining=0 then 'completed' else 'paused' end;
   elsif (p_action='resume' and s.status in ('paused','attention')) or (p_action='renew' and s.status='completed') then
     if p_input->'consent' is distinct from 'true'::jsonb then raise exception 'Confirm this renewal.';end if;
     if p.engagement_type='retainer' and exists(select from private.sphere_plan_receipts r
       where r.project_id=p_project and r.period_end>=s.next_day)
       then raise exception 'Review the latest retainer period before renewing.';end if;
     if s.next_day<today then raise exception 'Skip the expired cycle or set a new schedule.';end if;
     s.approved_by:=actor; s.status:='active'; s.remaining:=coalesce(quantity,s.remaining);
     perform private.sphere_repeat_check(s);
     if exists(select from private.sphere_repeats r where r.project_id=p_project and r.id<>s.id
        and (r.template=s.template or p.engagement_type='retainer') and r.status in ('active','paused','attention')) then
        raise exception 'There is already an open schedule.';end if;
     if exists(select from private.sphere_repeat_history h join private.sphere_repeats r on r.id=h.schedule
       where r.template=s.template and h.receipt is not null and h.cycle>=s.next_day)
       then raise exception 'A later cycle already exists.';end if;
   else raise exception 'This schedule action is unavailable.';end if;
   update private.sphere_repeats set status=s.status,approved_by=s.approved_by,next_day=s.next_day,remaining=s.remaining,
      sequence_number=s.sequence_number,event=null,revision=revision+1,changed_at=clock_timestamp() where id=s.id;
 end if;
 insert into private.sphere_repeat_history(id,schedule,event,cycle,actor,arguments)
    values(p_request,s.id,p_action,cycle_day,actor,p_input);
 return jsonb_build_object('id',s.id,'event',p_action);
end;$$;
revoke all on function public.sphere_recurrence(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.sphere_recurrence(uuid,text,jsonb,uuid) to anka_design_only;
notify pgrst,'reload schema';

-- sphere_channels
-- Owner-managed publishing identities. URLs are comparison data only, never fetched.
create table private.sphere_channel_destinations(
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 label text not null, account text not null, origin text not null, created_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(), retired_at timestamptz,
 unique(project_id,id)
);
create unique index sphere_active_destination on private.sphere_channel_destinations(project_id,origin,lower(account))
 where retired_at is null;
create table private.sphere_channel_routes(
 project_id uuid not null references public.projects(id), source_kind text not null, source_id uuid not null,
 target_id uuid, revision uuid not null, actor uuid not null references auth.users(id), changed_at timestamptz not null default clock_timestamp(),
 primary key(project_id,source_kind,source_id), foreign key(project_id,target_id) references private.sphere_channel_destinations(project_id,id)
);
-- Keep the original attempt and exact package, even if a new attempt is later authorized.
create table private.sphere_send_checks(
 attempt_id uuid primary key, delivery_id uuid not null, project_id uuid not null references public.projects(id),
 source_kind text not null, source_id uuid not null, page_id text not null, actor uuid not null references auth.users(id),
 copy_id uuid not null, design_id uuid, approval uuid, decision text not null check(decision in ('accepted','declined')),
 prior_state text not null, prior_revision integer not null, provider_reference text not null, note text not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table private.sphere_channel_destinations enable row level security;
alter table private.sphere_channel_routes enable row level security;
alter table private.sphere_send_checks enable row level security;
revoke all on private.sphere_channel_destinations,private.sphere_channel_routes,private.sphere_send_checks
 from public,anon,authenticated,anka_design_only,service_role;
alter table private.sphere_publishers drop constraint sphere_publishers_provider_check,
 add constraint sphere_publishers_provider_check check(provider in ('facebook','wordpress','manual'));
alter view private.sphere_destinations rename to sphere_connected_destinations;
create view private.sphere_destinations as
 select * from private.sphere_connected_destinations
 union all select project_id,'manual',id,label||' · '||account||' · '||origin
 from private.sphere_channel_destinations where retired_at is null;
revoke all on private.sphere_destinations from public,anon,authenticated,anka_design_only,service_role;

-- Reuse owner-only authority and the existing independent manager grant/revocation controls.
create function public.sphere_channel_setup(p_project uuid,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare name text:=btrim(p_input->>'label'); acct text:=btrim(p_input->>'account');
 host text:=lower(rtrim(btrim(p_input->>'origin'),'/')); target uuid;
begin
 perform public.sphere_publishing_access(p_project,'list');
 if not exists(select from public.projects where id=p_project and archived_at is null)
    or jsonb_typeof(p_input) is distinct from 'object' then raise insufficient_privilege; end if;
 if p_action='add' then
   if length(coalesce(name,'')) not between 1 and 60 or length(coalesce(acct,'')) not between 1 and 100
     or concat(name,acct) ~ '[[:cntrl:]<>]' or length(coalesce(host,'')) not between 12 and 250
     or host !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
     or host ~ '(^https://|[.])(facebook[.]com|fb[.]com|fb[.]watch|fb[.]me|localhost|local|internal)$'
     or exists(select from private.website_publication_targets t where t.project_id=p_project and
       lower(split_part(t.base_url,'/',3))=split_part(host,'/',3))
     then raise exception 'Enter the public HTTPS origin and account of a separate channel. Use existing Facebook and website controls for connected destinations.'; end if;
   insert into private.sphere_channel_destinations(project_id,label,origin,account,created_by)
    values(p_project,name,host,acct,auth.uid()) on conflict do nothing;
 elsif p_action='retire' then
   target:=(p_input->>'target')::uuid;
   update private.sphere_channel_destinations set retired_at=clock_timestamp()
     where project_id=p_project and id=target and retired_at is null;
   update private.sphere_publishers set revoked_at=clock_timestamp(),revoked_by=auth.uid()
     where project_id=p_project and provider='manual' and target_id=target and revoked_at is null;
 else raise invalid_parameter_value; end if;
 return public.sphere_publishing_access(p_project,'list');
end;$$;
revoke all on function public.sphere_channel_setup(uuid,text,jsonb) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_channel_setup(uuid,text,jsonb) to authenticated;

-- Keep the same exact-version, role, client and dependency checks, release evidence
-- log, queue ownership and manual verification workflow as Facebook reels.
do $channels$
declare def text; anchor text; first_at int; last_at int;
begin
 def:=pg_get_functiondef('private.sphere_release_context(uuid,text,uuid)'::regprocedure);
 anchor:='fb private.marketing_facebook_publish_accounts;';
 if strpos(def,anchor)=0 then raise exception 'Release context declaration changed';end if;
 def:=replace(def,anchor,anchor||' route private.sphere_channel_routes; dest private.sphere_channel_destinations;');
 anchor:=' else return null; end if;'||chr(10)||' stamp:=';
 if strpos(def,anchor)=0 then raise exception 'Release package signature changed'; end if;
 def:=replace(def,anchor,$patch$
   select * into route from private.sphere_channel_routes where project_id=p and source_kind=k and source_id=c;
   if route.revision is not null then
     -- A round trip to the same account must never recover a superseded release decision.
     info:=info||jsonb_build_object('route',route.revision);
   end if;
   if route.target_id is not null then
     select * into strict dest from private.sphere_channel_destinations where project_id=p and id=route.target_id;
     target:=dest.id; supported:=false;
     info:=info||jsonb_build_object('provider','manual','account',dest.account,'origin',dest.origin,
       'destination',dest.label,'target',target,'automatic',false,'retired',dest.retired_at is not null,
       'manual',approved and (v.id is null or f.id is not null),
       'connected',coalesce(slot.can_publish and slot.day is not null and dest.retired_at is null,false));
   end if;
$patch$||anchor);
 execute def;

 def:=pg_get_functiondef('public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb)'::regprocedure);
 first_at:=strpos(def,'if acct is distinct from p_input->>''account''');
 last_at:=strpos(def,'or published is null or not isfinite(published)');
 if first_at=0 or last_at<=first_at then raise exception 'Receipt validation changed';end if;
 def:=left(def,first_at-1)||$patch$
   if acct is distinct from p_input->>'account' or link is null or (
     case when s->>'provider'='manual' then
       length(link)>2000 or not starts_with(link,(s->>'origin')||'/')
       or substring(link from length(s->>'origin')+2) !~ '^[A-Za-z0-9_@~-][A-Za-z0-9_.:/?&=%@~-]*$'
     else acct !~ '^[0-9]+$' or length(link) not between 20 and 500
       or link !~ ('^https://(www[.])?facebook[.]com/(reel/[0-9]+|'||acct||'/(posts|videos|reels)/[A-Za-z0-9_-]+)/?$')
     end)
     $patch$||substring(def from last_at);
 def:=replace(def,'Check the Facebook link, Page ID and exact publication time against the approved day.',
    'Check the Facebook link or registered channel origin, account and exact publication time against the approved day.');
 execute def;
end;$channels$;

-- Lock the delivery first. A documented positive result is only a reference
-- for normal provider verification. It cannot mark anything delivered.
create function private.sphere_resolve_send(d private.marketing_destination_deliveries,p_input jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare outcome text:=p_input->>'decision'; ref text:=btrim(p_input->>'reference'); note text:=btrim(p_input->>'note');
begin
 if d.id is null or d.team_copy is null or d.attempt_id is null or d.facebook_page_id is null
    or d.id::text is distinct from p_input->>'delivery' or d.attempt_id::text is distinct from p_input->>'attempt'
    or d.team_copy::text is distinct from p_input->>'copy' or d.team_design::text is distinct from p_input->>'design'
    or d.facebook_page_id is distinct from p_input->>'page' or d.revision::text is distinct from p_input->>'revision'
    or not (d.state='unknown' or (d.state='sending' and d.updated_at<=clock_timestamp()-interval '15 minutes'))
   then raise exception 'Refresh the original attempt. Active or resolved sends cannot be changed.' using errcode='40001'; end if;
 if public.sphere_can_publish(d.project_id,'facebook',md5(d.facebook_page_id)::uuid) is not true then raise insufficient_privilege; end if;
 if outcome is null or outcome not in ('accepted','declined') or p_input->'checked' is distinct from 'true'::jsonb
   or jsonb_typeof(p_input->'note') is distinct from 'string' or length(coalesce(note,'')) not between 20 and 1200
   or length(coalesce(ref,'')) not between 3 and 100 then raise exception 'Document the exact provider decision and reference.';end if;
 if outcome='accepted' then
   if d.facebook_page_id !~ '^[0-9]+$' or ref !~ ('^'||d.facebook_page_id||'_[0-9]+$')
     or (d.remote_id is not null and d.remote_id<>ref) then raise exception 'Enter the original Page-prefixed Facebook post ID.';end if;
   perform pg_advisory_xact_lock(hashtextextended('sphere-post/'||ref,0));
   if exists(select from private.marketing_destination_deliveries where remote_id=ref and id<>d.id)
    then raise exception 'This provider reference already belongs to a delivery.';end if;
 else
   if d.remote_id is not null or ref !~ '^[A-Za-z0-9_-]{4,100}$' or p_input->'declined' is distinct from 'true'::jsonb
     then raise exception 'Document explicit non-acceptance with a provider case ID. Absence from a feed is insufficient.';end if;
 end if;
 insert into private.sphere_send_checks(attempt_id,delivery_id,project_id,source_kind,source_id,page_id,
  actor,copy_id,design_id,approval,decision,prior_state,prior_revision,provider_reference,note)
 values(d.attempt_id,d.id,d.project_id,d.record_kind,d.record_id,d.facebook_page_id,auth.uid(),
  d.team_copy,d.team_design,d.team_authorization,outcome,d.state,d.revision,ref,note);
 update private.marketing_destination_deliveries
  set state=case when outcome='accepted' then 'submitted' else 'planned' end,
    remote_id=case when outcome='accepted' then ref end,
    team_authorized_at=case when outcome='accepted' then team_authorized_at end,
    revision=revision+1,updated_at=clock_timestamp()
  where id=d.id and revision=d.revision and attempt_id=d.attempt_id;
 if not found then raise serialization_failure;end if;
 return jsonb_build_object('decision',outcome,'attempt',d.attempt_id);
end;$$;
revoke all on function private.sphere_resolve_send(private.marketing_destination_deliveries,jsonb)
 from public,anon,authenticated,anka_design_only,service_role;

-- A single entry point serializes target changes with the original team RPC.
-- Accepted, in-flight and uncertain sends cannot be redirected or bypassed.
alter function public.team_marketing_delivery(uuid,text,uuid,text,jsonb) set schema private;
alter function private.team_marketing_delivery(uuid,text,uuid,text,jsonb) rename to sphere_facebook_delivery_v1;
revoke all on function private.sphere_facebook_delivery_v1(uuid,text,uuid,text,jsonb)
 from public,anon,authenticated,anka_design_only,service_role;
create function public.team_marketing_delivery(p_project uuid,p_kind text,p_card uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r private.sphere_channel_routes; d private.marketing_destination_deliveries;
 s jsonb; current_package jsonb; targets jsonb; new_target uuid; resolution jsonb; provider text;
begin
 if p_action is null or p_kind is null or auth.uid() is null or auth.jwt()->>'client_id' is not null
   or p_kind not in ('project_task','engagement_work_item') or auth.role() not in ('anka_design_only','authenticated')
   then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,p_kind,p_card),0));
 select * into r from private.sphere_channel_routes where project_id=p_project and source_kind=p_kind and source_id=p_card;
 if p_action in ('authorize','begin') then
   if r.target_id is not null then raise exception 'This activity is assigned to a manual channel.';end if;
   return private.sphere_facebook_delivery_v1(p_project,p_kind,p_card,p_action,p_input);
 end if;
 s:=private.sphere_facebook_delivery_v1(p_project,p_kind,p_card,'read','{}');
 if s->>'channel' is distinct from 'social' then
   if p_action<>'read' then raise insufficient_privilege;end if;
   return s;
 end if;
 select * into d from private.marketing_destination_deliveries where project_id=p_project
   and record_kind=p_kind and record_id=p_card and id=(s#>>'{delivery,id}')::uuid for update;
 current_package:=private.sphere_release_context(p_project,p_kind,p_card);
 if p_action='read' then
   if s->>'manager'='true' then
     select coalesce(jsonb_agg(jsonb_build_object('id',ch.id,'label',ch.label,'account',ch.account,'origin',ch.origin,
       'granted',public.sphere_can_publish(p_project,'manual',ch.id)) order by ch.label,ch.account),'[]')
      into targets from private.sphere_channel_destinations ch where project_id=p_project and retired_at is null;
     select jsonb_build_object('decision',h.decision,'reference',h.provider_reference,'at',h.created_at,'note',h.note)
       into resolution from private.sphere_send_checks h where h.project_id=p_project and h.attempt_id=d.attempt_id;
   end if;
   return s||jsonb_build_object('targets',coalesce(targets,'[]'),'route',r.revision,'manual_target',r.target_id,
     'approved',current_package->'approved','client_pending',current_package->'client',
     'format',current_package->'mime','filename',current_package->'filename',
     'package_id',current_package->>'package','has_receipt',current_package#>>'{evidence,receipt,id}' is not null,
     'manual_required',current_package->'manual','fresh_plan',d.id is not null and (d.team_authorized_at is null or coalesce(d.team_authorized_at<=r.changed_at,false)),
     'attempt',d.attempt_id,'resolution',resolution,
     'original_caption',case when s->>'manager'='true' and d.state in ('unknown','sending') then d.caption end,
     'can_resolve',coalesce(s->>'manager'='true' and d.attempt_id is not null
      and public.sphere_can_publish(p_project,'facebook',md5(d.facebook_page_id)::uuid)
      and (d.state='unknown' or (d.state='sending' and d.updated_at<=clock_timestamp()-interval '15 minutes')),false));
 end if;
 if s->>'manager' is distinct from 'true' or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>8000
   then raise insufficient_privilege;end if;
 if p_action='resolve' then return private.sphere_resolve_send(d,p_input); end if;
 if p_action<>'route' or p_input->'confirmed' is distinct from 'true'::jsonb
   or p_input->>'request' is null or not p_input?'target' then raise invalid_parameter_value; end if;
 new_target:=(p_input->>'target')::uuid;
 if new_target is not null then
   perform from private.sphere_channel_destinations where id=new_target and project_id=p_project and retired_at is null for share;
   if not found then raise insufficient_privilege;end if;
 end if;
 provider:=case when new_target is null then 'facebook' else 'manual' end;
 if public.sphere_can_publish(p_project,provider,coalesce(new_target,md5(s->>'page_id')::uuid)) is not true then raise insufficient_privilege;end if;
 if r.revision::text=p_input->>'request' and r.actor=auth.uid() and r.target_id is not distinct from new_target then
    return jsonb_build_object('revision',r.revision);end if;
 if r.revision::text is distinct from p_input->>'previous' or new_target is not distinct from r.target_id
   or p_input->>'package' is distinct from current_package->>'package' or current_package->>'package' is null
   then raise exception 'Reopen the activity and check its version and destination.' using errcode='40001'; end if;
 if current_package#>>'{evidence,receipt,id}' is not null or current_package->>'pending'='true'
   or exists(select from private.marketing_destination_deliveries m where m.project_id=p_project and m.record_kind=p_kind
      and m.record_id=p_card and m.state<>'planned')
   then raise exception 'An existing publication or provider attempt cannot be redirected.';end if;
 insert into private.sphere_channel_routes(project_id,source_kind,source_id,target_id,revision,actor)
  values(p_project,p_kind,p_card,new_target,(p_input->>'request')::uuid,auth.uid())
  on conflict(project_id,source_kind,source_id) do update set target_id=excluded.target_id,
    revision=excluded.revision,actor=excluded.actor,changed_at=clock_timestamp();
 return jsonb_build_object('revision',p_input->>'request');
end;$$;
revoke all on function public.team_marketing_delivery(uuid,text,uuid,text,jsonb) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.team_marketing_delivery(uuid,text,uuid,text,jsonb) to authenticated,anka_design_only;

-- The original scheduling trigger still enforces manager, binding, grant, time
-- and exact package. A redirect additionally invalidates the old plan.
create function private.sphere_guard_route() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.team_copy is not null and new.state in ('planned','sending') and exists(
   select from private.sphere_channel_routes r where r.project_id=new.project_id and r.source_kind=new.record_kind
    and r.source_id=new.record_id and (r.target_id is not null or (new.state='sending' and
      (new.team_authorized_at is null or new.team_authorized_at<=r.changed_at))))
   then raise exception 'Reapprove the current destination before scheduling.';end if;
 return new;
end;$$;
revoke all on function private.sphere_guard_route() from public,anon,authenticated,anka_design_only,service_role;
create trigger sphere_guard_route before insert or update on private.marketing_destination_deliveries
 for each row execute function private.sphere_guard_route();

-- Dormant automatic plans must not mask an active manual destination.
do $state$
declare def text:=pg_get_functiondef('private.sphere_execution_state(uuid,text,uuid)'::regprocedure);
 anchor text:='if p_kind=''guideline_general''';
begin
 if strpos(def,anchor)=0 then raise exception 'Unexpected execution state routine';end if;
 execute replace(def,anchor,$patch$
 if exists(select from private.sphere_channel_routes r where r.project_id=p_project and r.source_kind=p_kind
   and r.source_id=p_source and r.target_id is not null) then
   manual:=private.sphere_manual_state(p_project,p_kind,p_source);
   if manual is not null then return manual;end if;
 end if;
 $patch$||anchor);
end;$state$;
notify pgrst,'reload schema';

-- sphere_results
-- Keep only operational decisions and their source coordinates. The stored
-- reporting reader, verified release, project work and Sales remain authoritative.
create table private.sphere_result_decisions (
 request_id uuid primary key, project_id uuid not null references public.projects(id),
 actor uuid not null references auth.users(id), action text not null check(action in ('review','capacity','assign')),
 input jsonb not null, receipt jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index sphere_result_recent on private.sphere_result_decisions(project_id,action,created_at desc);
alter table private.sphere_result_decisions enable row level security;
revoke all on private.sphere_result_decisions from public,anon,authenticated,anka_design_only,service_role;

-- Validate the exact resource, connection and brand against the current
-- reporting context. Never return config, tokens, CRM details or raw dimensions.
create function private.sphere_source_health(org uuid,p uuid)
returns jsonb language plpgsql set search_path='' as $$
declare b record; ctx jsonb; event record; obs record; j record; responsible uuid; label text;
 state text; advice text; sources jsonb:='[]'; last_ok timestamptz;
begin
 for b in
   select a.*,r.state as revision_state,r.revision_number,r.context_checksum from public.project_reporting_bindings a
   join lateral (select * from public.project_reporting_binding_revisions v where v.binding_id=a.id and v.project_id=p
    and v.organization_id=org order by revision_number desc limit 1) r on true
   where a.organization_id=org and a.project_id=p and r.state<>'revoked'
   order by a.resource_kind,a.resource_key,a.id
 loop
   begin
     ctx:=private.project_reporting_context(org,p,b.engagement_id,b.department_id,b.connection_id,b.resource_kind,b.resource_key);
   exception when insufficient_privilege or invalid_parameter_value then ctx:=null; end;
   select o.last_success_at,o.retrieved_at,o.fresh_until,o.completeness,o.value_state into obs
    from public.project_reporting_observations o
    where o.organization_id=org and o.project_id=p and o.binding_id=b.id and o.binding_revision_number=b.revision_number
     and o.context_checksum=b.context_checksum and o.source_acceptance='verified'
    order by o.retrieved_at desc,o.fresh_until nulls first,o.id limit 1;
   select max(o.last_success_at) into last_ok from public.project_reporting_observations o
    where o.organization_id=org and o.project_id=p and o.binding_id=b.id and o.binding_revision_number=b.revision_number
     and o.context_checksum=b.context_checksum and o.source_acceptance='verified';
   select e.state,e.occurred_at,e.next_retry_at into event from public.project_reporting_sync_events e
    where e.organization_id=org and e.project_id=p and e.binding_id=b.id and e.binding_revision_number=b.revision_number
     and e.context_checksum=b.context_checksum order by e.occurred_at desc,e.id desc limit 1;
   select job.state,updated_at,next_attempt_at,lease_expires_at into j from private.reporting_refresh_jobs job
    where organization_id=org and project_id=p and binding_id=b.id order by updated_at desc,id desc limit 1;
   state:=case
     when b.revision_state<>'enabled' then 'paused'
     when ctx is null or ctx->>'brand_id' is distinct from b.brand_id::text or
       ctx->>'selected_resource_matches' is distinct from 'true' or ctx->>'engagement_active' is distinct from 'true' then 'scope_changed'
     when ctx->>'connection_status' is distinct from 'verified' or ctx->>'connection_archived' is distinct from 'false'
       or ctx->>'credential_state' is distinct from 'available' then 'authorization_required'
     when ctx->>'context_checksum' is distinct from b.context_checksum then 'scope_changed'
     when event.state in ('permission_denied','disconnected','rate_limited','failed')
       and event.occurred_at>=coalesce(last_ok,'-infinity') then event.state
     when j.updated_at>=coalesce(last_ok,'-infinity') and (j.state in ('failed','denied','retry','uncertain')
       or (j.state='running' and j.lease_expires_at<now())) then case when j.state='running' then 'stalled' else j.state end
     when last_ok is null then 'no_verified_data'
     when obs.fresh_until is null or obs.fresh_until<=now() then 'stale'
     when obs.completeness<>'complete' or obs.value_state<>'available' then 'incomplete'
     else 'healthy' end;
   advice:=case when state='healthy' then null
      when state in ('authorization_required','disconnected','permission_denied','denied') then 'Ask an administrator to reconnect this exact resource and verify access.'
      when state in ('rate_limited','retry') then 'Check the scheduled retry before requesting another read.'
      when state='scope_changed' then 'Verify the brand, account and current reporting binding.'
      when state='paused' then 'Confirm whether the owner wants reporting resumed.'
      when state in ('stalled','uncertain') then 'Inspect the unfinished refresh and reconcile the previous job.'
      else 'Request a reporting refresh and confirm a new, complete observation.' end;
   select m.user_id,coalesce(nullif(f.full_name,''),u.email) into responsible,label
    from private.active_team_managers m join auth.users u on m.user_id=u.id left join public.profiles f on f.id=u.id
    where m.organization_id=org and private.bound_marketing_manager(org,p,m.user_id)
    order by (m.user_id=(select (d.receipt->>'owner')::uuid from private.sphere_result_decisions d
       where d.project_id=p and d.action='assign' and d.receipt->>'binding'=b.id::text
       order by d.created_at desc limit 1)) desc nulls last,m.user_id limit 1;
   sources:=sources||jsonb_build_array(jsonb_build_object(
     'id',b.id,'engagement',b.engagement_id,'connection',b.connection_id,'resource',b.resource_key,
     'kind',b.resource_kind,'revision',b.revision_number,'state',state,'advice',advice,
     'owner',responsible,'owner_name',coalesce(label,'Organization administrator'),'read',last_ok,
     'retrieved',obs.retrieved_at,'fresh_until',obs.fresh_until,'last_sync',event.state,
     'last_job',j.state,'retry',case when state in ('retry','rate_limited') then coalesce(event.next_retry_at,j.next_attempt_at) end));
 end loop;
 return sources;
end;$$;
revoke all on function private.sphere_source_health(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_outcomes(org uuid,p uuid,health jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare r record; release jsonb; proof uuid; released timestamptz; observations jsonb; attributed jsonb; answer jsonb:='[]';
begin
 for r in
  select b.source_kind k,b.source_id s,b.version_id,b.approved_design_version,v.title,
   a.input->'items'->i.position as plan,a.input->>'objectives' as objective,
   i.review_owner,activity.campaign_id
  from private.project_work_briefs b
  join private.work_content_versions v on v.project_id=p and v.id=b.version_id
  left join private.sphere_plan_items i on i.project_id=p and i.source_kind=b.source_kind and i.source_id=b.source_id
  left join private.sphere_plan_receipts a on a.project_id=p and a.request_id=i.request_id
  left join private.marketing_activity_details activity on activity.organization_id=org and activity.project_id=p
   and activity.record_kind=b.source_kind and activity.record_id=b.source_id
  where b.project_id=p and b.approved_version=b.version_id and b.source_kind in ('page','project_task','engagement_work_item')
   and (b.source_kind='page' or activity.channel='social')
   and private.sphere_execution_verified(p,b.source_kind,b.source_id)
  order by v.title,b.source_id
 loop
   release:=private.sphere_release_context(p,r.k,r.s);
   if release->>'approved' is distinct from 'true' or release->>'target' is null then continue; end if;
   if release->>'state'='verified' then
     proof:=(release#>>'{evidence,verify,id}')::uuid;
     released:=coalesce((release#>>'{evidence,receipt,published}')::timestamptz,(release#>>'{evidence,verify,at}')::timestamptz);
   else
     select d.id,d.delivered_at into proof,released from private.marketing_destination_deliveries d
      where d.organization_id=org and d.project_id=p and d.record_kind=r.k and d.record_id=r.s
        and d.state='delivered' and d.team_copy=r.version_id and d.team_design is not distinct from r.approved_design_version
        and d.facebook_page_id=release->>'account' and d.remote_id is not null
      order by d.delivered_at desc,d.id limit 1;
   end if;
   if proof is null or released is null or released>now() then continue; end if;
   -- Never assign an account-wide total to a creative. Restrict to matching
   -- placement/page revisions or explicit campaign and creative dimensions.
   select coalesce(jsonb_agg(to_jsonb(metric)),'[]') into observations from (
    select distinct on (o.binding_id,o.metric_key,o.period_start,o.period_end,o.dimensions_sha256)
      o.id,o.binding_id,o.metric_label,o.metric_value,o.unit,o.period_start,o.period_end,o.fresh_until,
      case when o.dimensions->>'release_id'=proof::text then 'Release ID'
        when pr.id is not null or wp.id is not null then 'Linked placement or page' else 'Campaign and creative' end attribution
    from public.project_reporting_observations o
    join jsonb_array_elements(health) h on h->>'id'=o.binding_id::text and h->>'state'='healthy'
       and h->>'revision'=o.binding_revision_number::text
    join public.project_reporting_binding_revisions b on b.organization_id=org and b.project_id=p and b.binding_id=o.binding_id
      and b.revision_number=o.binding_revision_number and b.context_checksum=o.context_checksum
    left join public.project_campaign_placement_revisions pr on pr.id=o.placement_revision_id and pr.organization_id=org and pr.project_id=p
      and ((r.k='project_task' and pr.project_task_id=r.s) or (r.k='engagement_work_item' and pr.engagement_work_item_id=r.s))
    left join public.project_website_page_revisions wp on wp.id=o.page_revision_id and wp.organization_id=org and wp.project_id=p
      and r.k='page' and wp.page_id=r.s
    where o.organization_id=org and o.project_id=p and o.source_acceptance='verified' and o.value_state='available'
      and o.completeness='complete' and o.fresh_until>now() and o.last_success_at>=released
      and o.period_start>=released::date and o.period_end<=current_date
      and (h->>'kind'<>'meta_facebook_page' or h->>'resource'=release->>'account')
      and (o.dimensions->>'release_id'=proof::text or (o.dimensions->>'release_id' is null and
        (pr.id is not null or wp.id is not null or (o.dimensions->>'campaign_id'=nullif(r.plan->>'campaign_id','')
           and o.dimensions->>'creative_id'=nullif(r.plan->>'creative_id','')))))
    order by o.binding_id,o.metric_key,o.period_start,o.period_end,o.dimensions_sha256,o.retrieved_at desc,o.id limit 100
   ) metric;
   -- Aggregate only Team-visible Sales contact records carrying an exact
   -- project + verified receipt. Never expose customer identities or sales data.
   select case when count(*)>0 then jsonb_build_object('contacts',count(*),
      'meetings',count(*) filter(where exists(select from public.sales_activities sa where sa.record_id=x.id
        and sa.kind='Meeting' and sa.occurred_at>=x.created_at and sa.occurred_at<=now()))) end
     into attributed from public.sales_records x where x.organization_id=org and x.kind='contact'
     and x.visibility='team' and not x.archived and x.created_at>=released and x.created_at<=now()
     and x.details->>'sphere_project_id'=p::text and x.details->>'sphere_release_id'=proof::text;
   answer:=answer||jsonb_build_array(jsonb_build_object('kind',r.k,'source',r.s,'title',r.title,'proof',proof,
    'copy',r.version_id,'design',r.approved_design_version,'target',release->>'target','released',released,
    'campaign',coalesce(nullif(r.plan->>'campaign_id',''),r.campaign_id::text),'creative',r.plan->>'creative_id',
    'link',r.plan->>'tracking_link','objective',r.objective,'conversion',r.plan->>'conversion_event',
    'review_date',r.plan->>'review_date','observations',observations,'sales',attributed));
 end loop;
 return answer;
end;$$;
revoke all on function private.sphere_outcomes(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_results(p_project uuid,p_action text default 'list',p_request uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; actor uuid:=auth.uid(); existing private.sphere_result_decisions; health jsonb; release_data jsonb;
 receipt jsonb; source jsonb; evidence jsonb; next_work jsonb; work jsonb; owners jsonb; estimates jsonb; history jsonb;
 period date:=(date_trunc('month',now() at time zone 'UTC'))::date; hours numeric; subtotal numeric; spend numeric;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.role() is null or auth.role() not in ('anka_design_only','authenticated') then
   raise insufficient_privilege; end if;
 select organization_id into org from public.projects where id=p_project and archived_at is null;
 if not found then raise insufficient_privilege; end if;
 if auth.role()='authenticated' then
   if p_action is distinct from 'health' or private.n6_project_configuration_authorized(org,p_project,actor) is not true then raise insufficient_privilege; end if;
 elsif private.bound_marketing_manager(org,p_project,actor) is not true then raise insufficient_privilege; end if;
 if p_action is null or p_action not in ('health','list','assign','capacity','review') then raise invalid_parameter_value; end if;
 if p_action not in ('health','list') then
   if p_request is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>16000 then raise invalid_parameter_value;end if;
   perform pg_advisory_xact_lock(hashtextextended(p_request::text,918));
   select * into existing from private.sphere_result_decisions where request_id=p_request;
   if found then
     if (existing.project_id,existing.actor,existing.action,existing.input) is distinct from (p_project,actor,p_action,p_input)
       then raise exception 'This request was already used.' using errcode='23505'; end if;
     return existing.receipt;
   end if;
 end if;
 if p_action<>'capacity' then health:=private.sphere_source_health(org,p_project);end if;
 if p_action='health' then return health; end if;
 if p_action in ('list','review') then
   release_data:=private.sphere_outcomes(org,p_project,health);
   select coalesce(jsonb_agg(jsonb_build_object('kind',a.source_kind,'source',a.source_id,'title',s.label,
     'owner',w.name,'due',a.due) order by a.due,s.label),'[]') into work
    from private.team_work_plan a join private.team_copy_owners(org,p_project) w on w.id=a.assignee
    join private.project_work_sources(org,p_project,true,true) s on s.id=a.source_id and s.kind=a.source_kind
    left join private.project_work_briefs b on b.project_id=p_project and b.source_kind=s.kind and b.source_id=s.id
    where a.project_id=p_project and a.due is not null and not coalesce(b.ready,false)
      and private.sphere_blocker(p_project,s.kind,s.id) is null;
 end if;
 if p_action='assign' then
   if not exists(select from jsonb_array_elements(health) h where h->>'id'=p_input->>'binding') or
      private.bound_marketing_manager(org,p_project,(p_input->>'owner')::uuid) is not true then raise insufficient_privilege;end if;
   receipt:=jsonb_build_object('binding',p_input->>'binding','owner',p_input->>'owner');
 elsif p_action='capacity' then
   if p_input->>'period' is distinct from period::text or coalesce(p_input->>'currency','')!~'^[A-Z]{3}$'
      or exists(select from unnest(array['hours','rate','direct','fee']) k where coalesce(p_input->>k,'')!~'^[0-9]{1,10}([.][0-9]{1,2})?$')
      or (p_input->>'hours')::numeric<=0 then raise exception 'Check month, currency, allocated hours and estimates.'; end if;
   receipt:=jsonb_build_object('period',period,'currency',p_input->>'currency','hours',(p_input->>'hours')::numeric,
     'rate',(p_input->>'rate')::numeric,'direct',(p_input->>'direct')::numeric,'fee',(p_input->>'fee')::numeric);
 elsif p_action='review' then
   select x into source from jsonb_array_elements(release_data) x where x->>'proof'=p_input->>'proof';
   if not found then raise exception 'Reopen the currently verified release.'; end if;
   select x into evidence from jsonb_array_elements(source->'observations') x where x->>'id'=p_input->>'observation';
   if (evidence is null and (nullif(p_input->>'observation','') is not null or p_input->>'decision' is distinct from 'inconclusive'))
     or coalesce(p_input->>'decision','') not in ('continue','revise','monitor','stop','inconclusive')
     or length(trim(coalesce(p_input->>'reason',''))) not between 1 and 1200
     or length(trim(coalesce(p_input->>'next',''))) not between 1 and 300
     or exists(select from unnest(array['baseline','target']) k where nullif(p_input->>k,'') is not null and p_input->>k!~'^-?[0-9]{1,14}([.][0-9]{1,6})?$')
     then raise exception 'Choose current evidence or mark the review inconclusive. Include a conclusion and next action.'; end if;
   select x into next_work from jsonb_array_elements(work) x
     where x->>'source'=p_input->>'next_source' and x->>'kind'=p_input->>'next_kind'
       and x->>'source'<>source->>'source';
   if not found then raise exception 'Select current assigned follow-up work with a deadline.'; end if;
   receipt:=jsonb_build_object('release',source-'observations','metric',evidence,'decision',p_input->>'decision',
     'reason',trim(p_input->>'reason'),'next',trim(p_input->>'next'),'work',next_work,
     'baseline',nullif(p_input->>'baseline','')::numeric,'target',nullif(p_input->>'target','')::numeric);
 else
   select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(nullif(f.full_name,''),u.email)) order by m.user_id),'[]') into owners
     from private.active_team_managers m join auth.users u on u.id=m.user_id left join public.profiles f on f.id=m.user_id
     where m.organization_id=org and private.bound_marketing_manager(org,p_project,m.user_id);
   select d.receipt into estimates from private.sphere_result_decisions d where d.project_id=p_project
      and d.action='capacity' and d.receipt->>'period'=period::text order by d.created_at desc limit 1;
   select round(sum(t.duration_minutes)::numeric/60,2) into hours from public.time_logs t
    where t.project_id=p_project and t.started_at>=period::timestamp at time zone 'UTC'
      and t.ended_at<=now() and t.ended_at>=t.started_at and t.duration_minutes>=0;
   subtotal:=(estimates->>'fee')::numeric;
   spend:=(estimates->>'direct')::numeric+hours*(estimates->>'rate')::numeric;
   select coalesce(jsonb_agg(x.row_data order by x.created_at desc),'[]') into history from
    (select d.created_at,d.receipt||jsonb_build_object('id',d.request_id,'at',d.created_at) row_data from private.sphere_result_decisions d
       where d.project_id=p_project and d.action='review' order by d.created_at desc limit 50) x;
   return jsonb_build_object('sources',health,'managers',owners,'releases',release_data,'work',work,'reviews',history,
     'month',period,'estimates',estimates,'logged',hours,'cost',round(spend,2),
     'margin',round(100*(subtotal-spend)/nullif(subtotal,0),1),'remaining',(estimates->>'hours')::numeric-hours);
 end if;
 insert into private.sphere_result_decisions values(p_request,p_project,actor,p_action,p_input,receipt,clock_timestamp());
 return receipt;
end;$$;
revoke all on function public.sphere_results(uuid,text,uuid,jsonb) from public,anon,service_role;
grant execute on function public.sphere_results(uuid,text,uuid,jsonb) to authenticated,anka_design_only;
notify pgrst,'reload schema';

-- sphere_sites
-- Layout revisions belong to a single verified site. These are rendering
-- instructions and version pointers, never a second task or approval queue.
create table private.sphere_site_layouts(
 id uuid primary key, project_id uuid not null references public.projects(id), target_id uuid not null references private.website_publication_targets(id),
 family text not null check(family in ('theme','home','service','location','about','contact','article','archive')),
 revision integer not null, model_page uuid not null, design_source uuid not null, qa uuid not null, approval uuid not null,
 settings jsonb not null, restores uuid references private.sphere_site_layouts(id), actor uuid not null references auth.users(id),
 fingerprint text not null, created_at timestamptz not null default clock_timestamp(),unique(project_id,target_id,family,revision)
);
create table private.sphere_site_bindings(
 id uuid primary key, project_id uuid not null references public.projects(id), page_id uuid not null, revision integer not null,
 theme uuid not null references private.sphere_site_layouts(id), layout uuid not null references private.sphere_site_layouts(id),
 copy_id uuid not null references private.work_content_versions(id), source_url text not null,
 options jsonb not null, original_id uuid references public.files(id), original_sha text,
 actor uuid not null references auth.users(id),fingerprint text not null,created_at timestamptz not null default clock_timestamp(),
 unique(project_id,page_id,revision)
);
alter table private.sphere_site_layouts enable row level security;
alter table private.sphere_site_bindings enable row level security;
revoke all on private.sphere_site_layouts,private.sphere_site_bindings from public,anon,authenticated,anka_design_only,service_role;

create view private.sphere_bound_pages as
 select distinct on(b.project_id,b.page_id) b.*,l.target_id,l.family,l.revision as layout_revision,t.revision as theme_revision
 from private.sphere_site_bindings b join private.sphere_site_layouts l on l.id=b.layout
 join private.sphere_site_layouts t on t.id=b.theme order by b.project_id,b.page_id,b.revision desc;
revoke all on private.sphere_bound_pages from public,anon,authenticated,anka_design_only,service_role;

-- References must be project-scoped, active, approved and client-cleared.
create function private.sphere_site_media(p uuid)
returns table(id uuid,name text,digest text,mime text) language sql stable set search_path='' as $$
 select distinct f.id,f.file_name::text,f.checksum::text,f.mime_type::text from public.files f
 join public.deliverable_versions d on d.file_id=f.id and d.project_id=p and d.organization_id=f.organization_id
 join private.project_work_briefs b on b.project_id=p and b.approved_design_version=d.id and b.approved_version=b.version_id and b.ready
 where f.project_id=p and f.archived_at is null and f.storage_bucket='work-card-files'
 and f.mime_type in ('image/jpeg','image/png','image/webp') and f.checksum ~ '^[0-9a-f]{64}$'
 and d.review_status in ('ready_for_client_review','client_approved','delivered_published')
 and (not d.client_approval_required or d.review_status in ('client_approved','delivered_published'))
$$;
revoke all on function private.sphere_site_media(uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_site_stamp(p uuid,c uuid,info jsonb)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('binding',b.id,'theme',t.id,'layout',l.id,'family',b.family,
   'current',coalesce(b.theme=t.id and b.layout=l.id and b.copy_id::text=info->>'copy'
    and b.target_id::text=info->>'target' and b.source_url=info->>'url'
    and (b.original_id is null or exists(select from private.sphere_site_media(p) f where f.id=b.original_id and f.digest=b.original_sha)),false))
 from private.sphere_bound_pages b
 join lateral(select id from private.sphere_site_layouts where project_id=p and target_id=b.target_id and family='theme' order by revision desc limit 1)t on true
 join lateral(select id from private.sphere_site_layouts where project_id=p and target_id=b.target_id and family=b.family order by revision desc limit 1)l on true
 where b.project_id=p and b.page_id=c
$$;
revoke all on function private.sphere_site_stamp(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

-- Include the binding only for pages that opted in. Do not invalidate other
-- packages. Existing destination checks, holds and authority still apply.
do $patch$
declare src text:=pg_get_functiondef('private.sphere_release_context(uuid,text,uuid)'::regprocedure);
 anchor text:='stamp:=encode(sha256(convert_to(info::text,';
begin
 if strpos(src,anchor)=0 then raise exception 'Release package signature not found';end if;
 execute replace(src,anchor,$inject$
 if k='page' and exists(select from private.sphere_site_bindings z where z.project_id=p and z.page_id=c) then
   info:=info||jsonb_build_object('site',private.sphere_site_stamp(p,c,info));
   if info#>>'{site,current}' is distinct from 'true' then
     approved:=false; info:=info||'{"approved":false}'::jsonb;
   end if;
 end if;
 $inject$||anchor);
end;$patch$;

create function public.sphere_site_library(p_project uuid,p_action text default 'list',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid(); org uuid; req uuid; page_id_ uuid; dest uuid; category text; previous uuid;
 design private.sphere_site_layouts; theme_ private.sphere_site_layouts; old private.sphere_site_layouts; page private.sphere_bound_pages;
 state jsonb; inv jsonb; prefs jsonb; receipt jsonb; fp text; current_copy uuid; title_ text; body_ text;
 original uuid; digest_ text; media_ jsonb; affected jsonb; label_ text;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null or actor_id is null then raise insufficient_privilege;end if;
 select organization_id into org from public.projects where id=p_project and archived_at is null;
 if org is null or not private.bound_marketing_manager(org,p_project,actor_id) then raise insufficient_privilege;end if;
 if p_action='list' then
  return jsonb_build_object(
   'layouts',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'family',l.family,'target',l.target_id,
    'revision',l.revision,'settings',l.settings,'model',l.model_page,'created',l.created_at,'restores',l.restores) order by l.revision desc)
    from private.sphere_site_layouts l where l.project_id=p_project),'[]'),
   'media',coalesce((select jsonb_agg(to_jsonb(f)) from private.sphere_site_media(p_project) f),'[]'),
   'pages',coalesce((select jsonb_agg(jsonb_build_object('id',i->>'id','title',coalesce(i->>'title',i->>'path'),'path',i->>'path',
     'target',s->>'target','destination',s->>'destination','state',s->>'state','copy',s->>'copy','approved',
     coalesce(b.ready and b.approved_version=b.version_id and b.copy_approved_version=b.version_id and b.change_target is null,false),
     'blocked',coalesce(s->>'client'='true' or s->>'hold'='true',false),'source',s->'source','package',s->>'package',
     'bound',case when z.id is not null then jsonb_build_object('id',z.id,'revision',z.revision,'layout',z.layout,'theme',z.theme,
      'family',z.family,'current',s#>'{site,current}','options',z.options,'original',z.original_id,'copy',z.copy_id,'target',z.target_id) end)
     order by i->>'path') from private.website_inventory_rows(org,p_project) i
     left join private.project_work_briefs b on b.project_id=p_project and b.source_kind='page' and b.source_id=(i->>'id')::uuid
     left join private.sphere_bound_pages z on z.project_id=p_project and z.page_id=(i->>'id')::uuid
     cross join lateral (select private.sphere_release_context(p_project,'page',(i->>'id')::uuid) as s offset 0) ctx),'[]'));
 end if;
 if p_action is null or p_action not in ('approve','rollback','bind','package') or jsonb_typeof(p_input) is distinct from 'object'
   or octet_length(p_input::text)>16000 then raise invalid_parameter_value; end if;
 req:=(p_input->>'request')::uuid; previous:=(p_input->>'previous')::uuid; page_id_:=(p_input->>'page')::uuid;
 dest:=(p_input->>'target')::uuid; category:=p_input->>'family';
 if dest is null or page_id_ is null then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended('site/'||p_project::text,904));
 if p_action<>'package' then
  if req is null then raise invalid_parameter_value;end if;
  fp:=encode(sha256(convert_to(p_action||p_input::text,'UTF8')),'hex');
  select jsonb_build_object('id',id,'replay',true) into receipt from (
     select id,actor,project_id,fingerprint from private.sphere_site_layouts where id=req
     union all select id,actor,project_id,fingerprint from private.sphere_site_bindings where id=req
    ) a where project_id=p_project and actor=actor_id and fingerprint=fp;
  if found then return receipt;end if;
  if exists(select from private.sphere_site_layouts where id=req) or exists(select from private.sphere_site_bindings where id=req)
   then raise exception 'Conflicting site request.';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,'page',page_id_),0));
 select i into inv from private.website_inventory_rows(org,p_project) i where i->>'id'=page_id_::text;
 if inv is null or private.sphere_blocker(p_project,'page',page_id_) is not null then raise insufficient_privilege;end if;
 state:=private.sphere_release_context(p_project,'page',page_id_);
 if state->>'target' is distinct from dest::text or state->>'package' is distinct from p_input->>'package'
   or state->>'url' is null or state->>'destination' !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?(/[^#?[:space:]]*)?$'
   then raise exception 'Reopen the verified website and current version.' using errcode='40001';end if;
 if state->>'hold'='true' or state->>'client'='true' or (p_action<>'package' and state->>'state' in ('reconcile','verification')) then raise exception 'Resolve the hold, client decision or pending delivery first.';end if;
 select b.version_id,v.body into current_copy,body_ from private.project_work_briefs b
  join private.work_content_versions v on v.id=b.version_id and v.project_id=p_project
  where b.project_id=p_project and b.source_kind='page' and b.source_id=page_id_
  and b.ready and b.approved_version=b.version_id and b.copy_approved_version=b.version_id and b.approved_by is not null and b.change_target is null
  and (not coalesce((b.detail->>'needs_design')::boolean,false) or state->>'design' is not null);
 if current_copy is null or nullif(trim(body_),'') is null then raise exception 'Approve the exact page content and design first.';end if;
 select * into page from private.sphere_bound_pages where project_id=p_project and page_id=page_id_;
 if p_action='package' then category:=page.family;end if;
 if category is null or category not in ('theme','home','service','location','about','contact','article','archive') then raise invalid_parameter_value;end if;
 select * into design from private.sphere_site_layouts where project_id=p_project and family=category and target_id=dest order by revision desc limit 1;
 select * into theme_ from private.sphere_site_layouts where project_id=p_project and family='theme' and target_id=dest order by revision desc limit 1;
 if p_action in ('approve','rollback') then
  if previous is distinct from design.id then raise exception 'The shared pattern changed. Review its impact again.' using errcode='40001';end if;
  select coalesce(jsonb_agg(b.page_id order by b.page_id),'[]') into affected from private.sphere_bound_pages b
   where b.project_id=p_project and b.target_id=dest and (category='theme' or b.family=category);
  if affected is distinct from p_input->'affected' or p_input->>'confirmed' is distinct from 'true'
    then raise exception 'Review the current affected pages before approval.'; end if;
  if exists(select from jsonb_array_elements_text(affected) a where
     private.sphere_release_context(p_project,'page',a::uuid)->>'state' in ('reconcile','verification','hold')) then
     raise exception 'Resolve outstanding page deliveries or holds before changing shared settings.';
  end if;
  if p_action='rollback' then
   select * into old from private.sphere_site_layouts where project_id=p_project and target_id=dest and family=category and id=(p_input->>'restore')::uuid and revision<design.revision;
   if old.id is null then raise exception 'Choose an earlier approved revision.';end if;
   prefs:=old.settings;
  else
   if state#>>'{source,approval}' is null or state#>>'{source,qa}' is null then raise exception 'Use a page with approved staging QA as the model.';end if;
   prefs:=p_input->'settings';
   if jsonb_typeof(prefs) is distinct from 'object' or octet_length(prefs::text)>2000 then raise invalid_parameter_value;end if;
   if category='theme' then
    if prefs-array['accent','brand','footer','nav','font']<>'{}' or coalesce(prefs->>'accent','') !~ '^#[0-9A-Fa-f]{6}$'
      or length(trim(coalesce(prefs->>'brand',''))) not between 1 and 90 or length(coalesce(prefs->>'footer',''))>240
      or coalesce(prefs->>'nav','') !~ '^/[a-zA-Z0-9/_-]*$' or prefs->>'nav' like '//%'
      or coalesce(prefs->>'font','') not in ('sans','serif') then raise exception 'Review brand, color, navigation and font.';end if;
   else
    if prefs-array['width','align','style']<>'{}' or coalesce(prefs->>'width','') not in ('narrow','wide')
      or coalesce(prefs->>'align','') not in ('left','center') or coalesce(prefs->>'style','') not in ('plain','banner')
      then raise exception 'Review layout values.';end if;
   end if;
   if exists(select from jsonb_each(prefs) v where jsonb_typeof(v.value)<>'string') then raise invalid_parameter_value;end if;
  end if;
  insert into private.sphere_site_layouts(id,project_id,target_id,family,revision,model_page,design_source,qa,approval,settings,restores,actor,fingerprint)
   values(req,p_project,dest,category,coalesce(design.revision,0)+1,coalesce(old.model_page,page_id_),
     coalesce(old.design_source,(state#>>'{source,id}')::uuid),coalesce(old.qa,(state#>>'{source,qa}')::uuid),
     coalesce(old.approval,(state#>>'{source,approval}')::uuid),prefs,old.id,actor_id,fp);
  return jsonb_build_object('id',req,'affected',affected);
 end if;
 if category='theme' or theme_.id is null or design.id is null then raise exception 'Approve a theme and page family for this website.'; end if;
 if p_action='bind' then
  if previous is distinct from page.id or design.id::text is distinct from p_input->>'layout' or theme_.id::text is distinct from p_input->>'theme'
    or current_copy::text is distinct from p_input->>'copy' then raise exception 'The layout or copy changed. Reopen this assignment.' using errcode='40001';end if;
  prefs:=coalesce(p_input->'options','{}');
  if jsonb_typeof(prefs) is distinct from 'object' or prefs-array['author','categories','tags']<>'{}' then raise invalid_parameter_value;end if;
  if category='article' then
    if coalesce(prefs->>'author','') !~ '^[1-9][0-9]{0,8}$'
      or coalesce(prefs->>'categories','') !~ '^[1-9][0-9]{0,8}(,[1-9][0-9]{0,8}){0,19}$'
      or coalesce(prefs->>'tags','') !~ '^([1-9][0-9]{0,8}(,[1-9][0-9]{0,8}){0,19})?$'
      then raise exception 'Set a WordPress author, categories and optional tags by ID.';end if;
  elsif category='archive' then
    if coalesce(prefs->>'categories','') !~ '^[1-9][0-9]{0,8}(,[1-9][0-9]{0,8}){0,19}$' then raise exception 'Select archive categories.';end if;
  else prefs:='{}';end if;
  original:=(p_input->>'original')::uuid;
  if original is not null then
    select digest into digest_ from private.sphere_site_media(p_project) where id=original;
    if digest_ is null then raise exception 'Select an approved original in this project.';end if;
  end if;
  if page.theme=theme_.id and page.layout=design.id and page.copy_id=current_copy and page.source_url=state->>'url'
    and page.options=prefs and page.original_id is not distinct from original and page.original_sha is not distinct from digest_ then
    return jsonb_build_object('id',page.id,'reused',true,'unchanged',true);
  end if;
  insert into private.sphere_site_bindings(id,project_id,page_id,revision,theme,layout,copy_id,source_url,options,original_id,original_sha,actor,fingerprint)
   values(req,p_project,page_id_,coalesce(page.revision,0)+1,theme_.id,design.id,current_copy,state->>'url',prefs,original,digest_,actor_id,fp);
  return jsonb_build_object('id',req,'reused',page.theme=theme_.id and page.layout=design.id);
 end if;
 if state#>>'{site,current}' is distinct from 'true' or page.id::text is distinct from p_input->>'binding'
   or state->>'approved' is distinct from 'true' then raise exception 'Rebind this page to the current approved layout and copy.';end if;
 if page.original_id is not null then select to_jsonb(x) into media_ from private.sphere_site_media(p_project) x where x.id=page.original_id;end if;
 select nullif(trim(detail->>'cta'),'') into label_ from private.project_work_briefs
 where project_id=p_project and source_kind='page' and source_id=page_id_;
 title_:=coalesce(nullif(trim(inv->>'title'),''),inv->>'path');
 return jsonb_build_object('schema','anka-site-draft-v1','project',p_project,'page',page_id_,'target',dest,
   'destination',state->>'destination','url',state->>'url','title',title_,'body',body_,'cta',label_,
   'family',category,'type',case when category='article' then 'post' else 'page' end,
   'theme',theme_.settings,'layout',design.settings,'options',page.options,'media',media_,
   'seo',jsonb_build_object('title',state#>>'{seo_fields,title}','description',state#>>'{seo_fields,description}'),
   'versions',jsonb_build_object('theme',theme_.id,'layout',design.id,'binding',page.id,'copy',current_copy,'package',state->>'package'));
end;$$;
revoke all on function public.sphere_site_library(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sphere_site_library(uuid,text,jsonb) to anka_design_only;
notify pgrst,'reload schema';

-- sphere_prepare
-- Automatic first drafts are disabled until the owner approves a specific
-- project, model, signed-off brand version, bounded lifetime and total cost.
-- Each assignment can consume at most one dispatch, even after a policy renewal.
create table private.sphere_prep_policy (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 owner_id uuid not null references auth.users(id), model_id uuid not null, brand_version uuid not null,
 cap bigint not null check(cap between 1 and 100000000),
 starts timestamptz not null default clock_timestamp(), expires timestamptz not null,
 stopped timestamptz, checked timestamptz, issue text
);
create unique index sphere_prep_one on private.sphere_prep_policy(project_id) where stopped is null;
create table private.sphere_prep_jobs (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 policy_id uuid not null references private.sphere_prep_policy(id), kind text not null, source_id uuid not null,
 context_data jsonb not null, token uuid not null default gen_random_uuid(),
 state text not null default 'queued' check(state in ('queued','blocked','claimed','unknown','stale','invalid','saved')),
 reason text, sent boolean not null default false, opened timestamptz not null default clock_timestamp(), updated timestamptz not null default clock_timestamp(),
 message_id uuid, claim_id uuid, conversation_id uuid, run_id uuid, ceiling bigint, cost bigint,
 checks jsonb, version_id uuid, unique(project_id,kind,source_id)
);
alter table private.sphere_prep_policy enable row level security;
alter table private.sphere_prep_jobs enable row level security;
revoke all on private.sphere_prep_policy,private.sphere_prep_jobs from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_prep_brand(p uuid) returns uuid
language sql stable set search_path='' as $$
 select b.version_id from private.project_work_briefs b join private.work_content_versions v
 on v.project_id=b.project_id and v.id=b.version_id where b.project_id=p and b.source_kind='guideline_general'
 and b.source_id=p and b.version_id=b.approved_version and b.ready and nullif(trim(v.body),'') is not null
$$;
create function private.sphere_prep_valid(rule private.sphere_prep_policy) returns boolean
language sql stable set search_path='' as $$
 select rule.stopped is null and rule.expires>clock_timestamp() and exists(
   select from public.projects p join public.organizations o on o.id=p.organization_id and o.status='active'
   join public.organization_memberships m on m.organization_id=o.id and m.user_id=rule.owner_id
   join auth.users u on u.id=rule.owner_id and to_jsonb(u)->>'deleted_at' is null
    and coalesce((to_jsonb(u)->>'banned_until')::timestamptz<=clock_timestamp(),true)
   join public.context_chat_organization_models model on model.organization_id=o.id and model.id=rule.model_id
   join public.integration_connections c on c.organization_id=o.id and c.id=model.connector_connection_id
   where p.id=rule.project_id and p.archived_at is null and p.status='active'
   and m.status='active' and m.member_kind='team' and m.role='system_owner'
   and rule.brand_version=private.sphere_prep_brand(p.id)
   and ((p.engagement_type='internal' and p.client_id is null and not exists(
     select from public.engagements e where e.project_id=p.id))
     or (p.engagement_type in ('retainer','project') and exists(
       select from public.engagements e join public.agency_clients a on a.organization_id=e.organization_id and a.id=e.client_id
       join public.clients cl on cl.organization_id=e.organization_id and cl.id=a.canonical_client_id
       join public.brands b on b.organization_id=e.organization_id and b.client_id=a.id and b.id=e.brand_id
       where e.organization_id=p.organization_id and e.project_id=p.id and e.status='active' and e.engagement_type=p.engagement_type
         and cl.id=p.client_id and cl.status in ('active','lead') and a.status in ('active','prospect') and b.status='active')))
   and c.status='verified' and c.archived_at is null and c.provider='openai' and model.revoked_at is null
   and model.model_id in ('gpt-6-luna','gpt-6.1-sol'))
$$;

-- Only manager-confirmed plans made during this authorization. No private
-- messages, previous jobs or loose project files are part of the model input.
create function private.sphere_prep_context(rule private.sphere_prep_policy,k text,s uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('project_id',p.id,'project',left(p.name,240),'kind',k,'source_id',s,
   'engagement_brand', (select e.brand_id from public.engagements e where e.project_id=p.id and e.organization_id=p.organization_id and e.status='active' order by e.id limit 1),
   'title',left(source.label,240),'assignment_revision',a.revision,'plan',i.request_id,
   'item_type',i.item_type,'channel',i.channel,'needs_design',i.needs_design,
   'brief',left(i.brief,2200),'objectives',left(r.input->>'objectives',1000),'exclusions',left(r.input->>'exclusions',800),
   'service_scope_id',sc.id,'scope_revision',sc.revision,'brand_version',v.id,
   'brand',left(v.body,4000),'brand_truncated',length(v.body)>4000)
 from public.projects p join private.sphere_plan_items i on i.project_id=p.id and i.source_kind=k and i.source_id=s
 join private.sphere_plan_receipts r on r.project_id=p.id and r.request_id=i.request_id
 join public.project_service_scopes sc on sc.id=i.service_scope_id and sc.project_id=p.id and sc.organization_id=p.organization_id and sc.status='active'
 join private.team_work_plan a on a.project_id=p.id and a.source_kind=k and a.source_id=s
 join private.work_content_versions v on v.project_id=p.id and v.id=rule.brand_version
 join lateral private.project_work_sources(p.organization_id,p.id,true,true) source on source.kind=k and source.id=s
 where p.id=rule.project_id and private.sphere_prep_valid(rule) and r.created_at>=rule.starts
   and not exists(select from auth.users acct where acct.id in (r.actor,i.review_owner,a.assignee)
     and (to_jsonb(acct)->>'deleted_at' is not null or (to_jsonb(acct)->>'banned_until')::timestamptz>clock_timestamp()))
   and private.bound_marketing_manager(p.organization_id,p.id,r.actor)
   and private.bound_marketing_manager(p.organization_id,p.id,i.review_owner)
   and exists(select from private.team_copy_owners(p.organization_id,p.id) w where w.id=a.assignee)
   and (k='page' or (k='project_task' and exists(select from public.tasks t where t.id=s and t.project_id=p.id
      and t.status not in ('done','cancelled') and t.archived_at is null)))
   and nullif(btrim(i.brief),'') is not null and private.sphere_blocker(p.id,k,s) is null
   and not exists(select from private.project_work_briefs b where b.project_id=p.id and b.source_kind=k and b.source_id=s)
   and not exists(select from private.work_card_primary b where b.project_id=p.id and b.card_kind=k and b.card_id=s and b.asset_kind='content')
   and not exists(select from private.sphere_drafts d where d.project_id=p.id and d.kind=k and d.source_id=s and d.slot='form' and d.body is not null)
$$;
revoke all on function private.sphere_prep_brand(uuid),private.sphere_prep_valid(private.sphere_prep_policy),
 private.sphere_prep_context(private.sphere_prep_policy,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_prepare(p_project uuid,p_action text default 'list',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); org uuid; owner_access boolean; rule private.sphere_prep_policy;
 brand uuid; items jsonb; model uuid; cap bigint; days integer; total bigint; options jsonb;
begin
 select organization_id into org from public.projects where id=p_project and archived_at is null;
 if actor is null or org is null or auth.jwt()->>'client_id' is not null or auth.role() is null then raise insufficient_privilege;end if;
 owner_access:=auth.role()='authenticated' and exists(select from public.organization_memberships m
 join public.organizations o on o.id=m.organization_id and o.status='active'
 where m.organization_id=org and m.member_kind='team' and m.status='active' and m.role='system_owner' and m.user_id=actor);
 if not owner_access and (auth.role()<>'anka_design_only' or not private.bound_marketing_manager(org,p_project,actor)) then
  raise insufficient_privilege;end if;
 if not owner_access and p_action not in ('list','pause') then raise insufficient_privilege; end if;
 if p_action<>'list' then perform pg_advisory_xact_lock(hashtextextended(p_project::text,905));end if;
 brand:=private.sphere_prep_brand(p_project);
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'model',m.model_id) order by m.model_id),'[]') into options
 from public.context_chat_organization_models m join public.integration_connections c on c.id=m.connector_connection_id
 where c.organization_id=org and m.organization_id=org and c.archived_at is null and c.status='verified'
 and c.provider='openai' and m.revoked_at is null and m.model_id in ('gpt-6-luna','gpt-6.1-sol');
 select * into rule from private.sphere_prep_policy where project_id=p_project and stopped is null;
 if p_action='enable' then
   model:=(p_input->>'model')::uuid; cap:=(p_input->>'cap')::bigint; days:=(p_input->>'days')::integer;
   if rule.id is not null or brand is null or brand is distinct from (p_input->>'brand')::uuid or
    coalesce(days,0) not between 1 and 30 or coalesce(cap,0) not between 1 and 100000000 or
    not exists(select from jsonb_array_elements(options) m where m->>'id'=model::text)
    or not exists(select from public.projects where id=p_project and status='active')
    then raise exception 'Stop the current policy and verify the active project, brand, model, total and expiry.'; end if;
   if exists(select from private.sphere_prep_jobs where project_id=p_project and state in ('unknown','claimed')) then
     raise exception 'Reconcile the previous paid attempt before enabling more work.';end if;
   insert into private.sphere_prep_policy(project_id,owner_id,brand_version,model_id,cap,expires)
   values(p_project,actor,brand,model,cap,clock_timestamp()+make_interval(days=>days)) returning * into rule;
 elsif p_action='pause' then
   update private.sphere_prep_policy set stopped=clock_timestamp() where project_id=p_project and id=(p_input->>'id')::uuid and stopped is null;
   if not found then raise exception 'Policy changed. Refresh first.'; end if;
   rule:=null;
 elsif p_action='retry' then
   -- Only preflight failures. A provider claim, even a timed-out one, is never retried.
   update private.sphere_prep_jobs set state='queued',sent=false,token=gen_random_uuid(),reason=null,updated=clock_timestamp()
   where project_id=p_project and policy_id=rule.id and id=(p_input->>'id')::uuid and state='blocked'
    and claim_id is null and private.sphere_prep_valid(rule)
    and context_data=private.sphere_prep_context(rule,kind,source_id);
   if not found then raise exception 'The job changed or has a provider claim. Review its source and receipt.'; end if;
 elsif p_action is distinct from 'list' then raise invalid_parameter_value;
 end if;
 select coalesce(sum(coalesce(cost,ceiling)),0) into total from private.sphere_prep_jobs where policy_id=rule.id;
 select coalesce(jsonb_agg(to_jsonb(j) order by j.opened desc),'[]') into items from (
   select id,policy_id,kind,source_id,context_data->>'title' as title,context_data->>'plan' as plan,
   context_data->>'brand_version' as brand_version,state,reason,opened,updated,ceiling,cost,version_id,checks,run_id,claim_id
   from private.sphere_prep_jobs where project_id=p_project order by opened desc limit 30) j;
 return jsonb_build_object('owner',owner_access,'brand',brand,'models',options,'jobs',items,'spent',total,
  'policy',case when rule.id is not null then (to_jsonb(rule)-'owner_id')||jsonb_build_object('valid',private.sphere_prep_valid(rule)) end);
end;$$;
revoke all on function public.sphere_prepare(uuid,text,jsonb) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_prepare(uuid,text,jsonb) to authenticated,anka_design_only;

-- This is the only worker API. Its caller must hold the server role AND the
-- random challenge for this attempt. Tokens and connector secrets never reach the UI.
create function public.sphere_prep_worker(p_job uuid,p_token uuid,p_action text,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 job private.sphere_prep_jobs; rule private.sphere_prep_policy; org uuid; message uuid; conversation uuid;
 launch jsonb; reservation jsonb; claim jsonb; model record; max_cost bigint; consumed bigint; prompt text;
 result jsonb; run uuid; amount bigint; body jsonb; flags jsonb:='[]'; code text; saved uuid; evidence text;
begin
 if auth.role() is distinct from 'service_role' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 select * into job from private.sphere_prep_jobs where id=p_job and token=p_token;
 if not found then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(job.project_id::text,905));
 select * into job from private.sphere_prep_jobs where id=p_job and token=p_token for update;
 if not found then raise insufficient_privilege;end if;
 select * into strict rule from private.sphere_prep_policy where id=job.policy_id for update;
 select organization_id into strict org from public.projects where id=job.project_id;
 prompt:=job.context_data::text;
 if p_action in ('open','claim','reject') then
   if job.state<>'queued' or not job.sent or job.updated < clock_timestamp()-interval '5 minutes' then
    return jsonb_build_object('status','closed');end if;
   if job.context_data is distinct from private.sphere_prep_context(rule,job.kind,job.source_id) then
     update private.sphere_prep_jobs set state='stale',reason='Assignment, access or approved source changed.',updated=clock_timestamp() where id=job.id;
     return jsonb_build_object('status','stale');
   end if;
   select c.secret_name,m.model_id into strict model from public.context_chat_organization_models m
    join public.integration_connections c on c.organization_id=m.organization_id and c.id=m.connector_connection_id
    where m.id=rule.model_id and m.organization_id=org and m.revoked_at is null
     and c.status='verified' and c.provider='openai' and c.archived_at is null;
   if p_action='open' then
     return jsonb_build_object('status','open','prompt',prompt,'model',model.model_id,'key_name',model.secret_name,'owner',rule.owner_id);
   elsif p_action='reject' then
     update private.sphere_prep_jobs set state='blocked',reason='Check paid execution, model availability, credential and current pricing.',updated=clock_timestamp() where id=job.id;
     return jsonb_build_object('status','blocked');
   end if;
   max_cost:=(p_input->>'maximum')::bigint;
   select coalesce(sum(coalesce(cost,ceiling)),0) into consumed from private.sphere_prep_jobs where policy_id=rule.id;
   if coalesce(max_cost,0)<=0 or max_cost>rule.cap-consumed or p_input->>'model' is distinct from model.model_id
    or p_input->>'hash' is distinct from encode(sha256(convert_to(prompt,'UTF8')),'hex') then
     update private.sphere_prep_jobs set state='blocked',reason='Project allowance or model selection does not cover this job.',updated=clock_timestamp() where id=job.id;
     return jsonb_build_object('status','blocked');
   end if;
   begin
     launch:=public.start_context_chat_human_message(gen_random_uuid(),org,rule.owner_id,'project_team',job.project_id,null,job.id,
        'Automatic first draft authorized by project policy '||rule.id::text||' for work '||job.source_id::text);
     message:=(launch#>>'{message,id}')::uuid; conversation:=(launch#>>'{conversation,id}')::uuid;
     update public.department_chat_conversations set shared_execution_only=true where id=conversation and owner_id=rule.owner_id;
     if not found then raise insufficient_privilege; end if;
     reservation:=public.reserve_context_chat_budget(org,conversation,message,rule.model_id,rule.owner_id,max_cost);
     if reservation->>'status' is distinct from 'reserved' then raise insufficient_privilege;end if;
     claim:=public.claim_context_chat_dispatch(org,message,rule.owner_id,job.id,p_input->>'hash');
     if claim->>'status' is distinct from 'claimed' or claim->>'claim_id' is null or claim->>'must_not_submit' is distinct from 'false'
       or (claim->>'model_configuration_id')::uuid is distinct from rule.model_id then raise insufficient_privilege; end if;
   exception when others then
     update private.sphere_prep_jobs set state='blocked',reason='Organization budget, model or dispatch preflight refused the job ('||sqlstate||').',
       updated=clock_timestamp() where id=job.id;
     return jsonb_build_object('status','blocked');
   end;
   update private.sphere_prep_jobs set state='claimed',claim_id=(claim->>'claim_id')::uuid,ceiling=max_cost,
    conversation_id=conversation,message_id=message,updated=clock_timestamp() where id=job.id;
   return jsonb_build_object('status','claimed','claim',claim->>'claim_id');
 end if;
 if job.state<>'claimed' then return jsonb_build_object('status',job.state);end if;
 if p_action='unknown' then
   perform public.reconcile_context_chat_budget(org,job.message_id,'uncertain',null,null,'Check Sphere job '||job.id::text);
   update private.sphere_prep_jobs set state='unknown',reason='Reconcile provider outcome. No automatic resend.',updated=clock_timestamp() where id=job.id;
   return jsonb_build_object('status','unknown');
 end if;
 if p_action is distinct from 'finish' then raise invalid_parameter_value;end if;
 amount:=(p_input->>'cost')::bigint;
 if amount is null or amount<0 or amount>job.ceiling or nullif(p_input->>'response_id','') is null then raise invalid_parameter_value;end if;
 select model_id into strict code from public.context_chat_organization_models where id=rule.model_id and organization_id=org;
 if code is distinct from p_input->>'model' then raise invalid_parameter_value; end if;
 -- Keep billing evidence even when an in-flight source changed, or structured
 -- content was unusable. No automatic route can publish or approve a version.
 insert into public.ai_runs(organization_id,user_id,capability,status,context_chat_conversation_id,
  context_chat_message_id,context_chat_model_configuration_id,provider,model,input_text,output_text,
  context_manifest,latency_ms,input_tokens,output_tokens,estimated_cost_microusd,human_decision)
 values(org,rule.owner_id,'context_chat_answer','completed',job.conversation_id,job.message_id,rule.model_id,
  'openai',code,prompt,p_input->>'text',
  jsonb_build_object('project_id',job.project_id,'source_kind','sphere_first_draft','job_id',job.id,
   'dispatch_claim_id',job.claim_id,'prompt_sha256',encode(sha256(convert_to(prompt,'UTF8')),'hex'),
   'provider_response_id',p_input->>'response_id','pricing',p_input->'pricing','usage',p_input->'usage',
   'policy',rule.id,'brand_version',rule.brand_version,'plan',job.context_data->'plan'),
  (p_input->>'latency')::integer,(p_input#>>'{usage,input_tokens}')::integer,(p_input#>>'{usage,output_tokens}')::integer,
  amount,'pending') returning id into run;
 perform public.reconcile_context_chat_budget(org,job.message_id,'settled',amount,run,'Sphere first draft '||job.id::text);
 perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',job.project_id,job.kind,job.source_id),0));
 perform 1 from private.team_work_plan where project_id=job.project_id and source_kind=job.kind and source_id=job.source_id for update;
 if job.context_data is distinct from private.sphere_prep_context(rule,job.kind,job.source_id) then
   code:='stale'; evidence:='Work or approval changed in flight. Draft was not applied.';
 else
   begin
     result:=(p_input->>'text')::jsonb;
     if jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'copy') is distinct from 'string'
      or length(btrim(result->>'copy')) not between 1 and 16000 or exists(
        select from jsonb_each(result) e where jsonb_typeof(e.value)<>'string') then raise invalid_parameter_value; end if;
     body:=jsonb_build_object('keywords',left(result->>'keywords',500),'seo_title',left(result->>'seo_title',250),
      'seo_description',left(result->>'seo_description',500),'cta',left(result->>'cta',500),
      'instructions',left(coalesce(nullif(result->>'instructions',''),job.context_data->>'brief'),3500),
      'needs_design',job.context_data->'needs_design');
     if nullif(trim(body->>'cta'),'') is null then flags:=flags||'["Missing CTA"]'::jsonb; end if;
     if result->>'copy' ~* '(lorem ipsum|\[insert|\[placeholder|\mTBD\M|\mTODO\M)' then flags:=flags||'["Replace placeholders"]'::jsonb; end if;
     if job.kind='page' and (coalesce(length(body->>'seo_title'),0) not between 1 and 65
       or coalesce(length(body->>'seo_description'),0) not between 1 and 170) then flags:=flags||'["Review SEO title and description"]'::jsonb; end if;
     if (job.context_data->>'brand_truncated')::boolean then flags:=flags||'["Read full approved guidelines"]'::jsonb; end if;
     if nullif(btrim(result->>'gaps'),'') is not null then flags:=flags||jsonb_build_array('AI review · '||left(result->>'gaps',500)); end if;
     saved:=gen_random_uuid();
     insert into private.work_content_versions(id,project_id,document_id,version,title,body,author)
       values(saved,job.project_id,saved,1,job.context_data->>'title',result->>'copy',rule.owner_id);
     insert into private.work_asset_pins(project_id,card_kind,card_id,asset_kind,asset_id,created_by)
       values(job.project_id,job.kind,job.source_id,'content',saved,rule.owner_id);
     insert into private.work_card_primary(project_id,card_kind,card_id,asset_kind,asset_id)
       values(job.project_id,job.kind,job.source_id,'content',saved) on conflict do nothing;
     insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,detail,ready)
       values(job.project_id,job.kind,job.source_id,saved,body,false);
     code:='saved'; evidence:='Draft only. Verify facts and references before submission.';
   exception when others then
     code:='invalid'; saved:=null; evidence:='Review paid output and work linkage ('||sqlstate||'). No automatic retry.';
   end;
 end if;
 update private.sphere_prep_jobs set state=code,reason=evidence,cost=amount,run_id=run,checks=flags,version_id=saved,updated=clock_timestamp()
  where id=job.id;
 return jsonb_build_object('status',code,'version_id',saved);
end;$$;
revoke all on function public.sphere_prep_worker(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_prep_worker(uuid,uuid,text,jsonb) to service_role;

-- Only the trusted scheduler can run this function. It sends a random, single-job
-- challenge, never credentials, the prompt, a project ID or a customer's data.
create function private.sphere_prepare_tick(p_ref text default current_setting('app.settings.project_ref',true))
returns integer language plpgsql security definer set search_path='' as $$
declare rule private.sphere_prep_policy; job private.sphere_prep_jobs; candidate record;
 target text; sent_count integer:=0; snapshot jsonb; dispatched bigint; org uuid; settled record;
begin
 if not pg_try_advisory_xact_lock(910114,905) then return 0; end if;
 if p_ref ~ '^[a-z0-9]{20}$' then target:='https://'||p_ref||'.supabase.co/functions/v1/sphere-prepare'; end if;
 -- A network or worker timeout can never be treated as evidence of zero cost.
 for job in select * from private.sphere_prep_jobs where
   (state='claimed' and updated<clock_timestamp()-interval '10 minutes') or state='unknown'
   order by updated limit 100 for update skip locked
 loop
   select p.organization_id into org from public.projects p where p.id=job.project_id;
   begin
     select status,actual_cost_microusd,ai_run_id into settled from private.ai_execution_step_budget_reservations
       where organization_id=org and context_chat_message_id=job.message_id;
     if settled.status in ('settled','released') then
       update private.sphere_prep_jobs set state='invalid',cost=coalesce(settled.actual_cost_microusd,0),run_id=settled.ai_run_id,
        reason='Billing reconciled. Review manually before drafting.',updated=clock_timestamp() where id=job.id;
     elsif job.state='claimed' then
       perform public.reconcile_context_chat_budget(org,job.message_id,'uncertain',null,null,'Check Sphere job '||job.id::text);
       update private.sphere_prep_jobs set state='unknown',reason='Timed out after claim. Reconcile before continuing.',updated=clock_timestamp() where id=job.id;
     end if;
   exception when others then
     update private.sphere_prep_jobs set state='unknown',reason='Reconcile organization budget and claim.',updated=clock_timestamp() where id=job.id;
   end;
 end loop;
 update private.sphere_prep_jobs set state='blocked',reason='Worker unavailable before dispatch. Check deployment and try preflight again.',updated=clock_timestamp()
   where state='queued' and sent and updated<clock_timestamp()-interval '10 minutes';
 for rule in select * from private.sphere_prep_policy where stopped is null order by checked nulls first limit 40
 loop
  begin
   if not pg_try_advisory_xact_lock(hashtextextended(rule.project_id::text,905)) then continue; end if;
   update private.sphere_prep_policy set checked=clock_timestamp(),issue=null where id=rule.id and stopped is null;
   if not found then continue; end if;
   if target is null or private.sphere_prep_valid(rule) is not true then
     update private.sphere_prep_policy set issue='Check scheduler, expiry, brand approval, model and owner access.' where id=rule.id;
     continue;
   end if;
   if exists(select from private.sphere_prep_jobs j where j.project_id=rule.project_id
    and (j.state in ('claimed','unknown') or (j.policy_id=rule.id and (j.state='blocked' or (j.state='queued' and j.sent))))) then
     update private.sphere_prep_policy set issue='Pending work or an exception needs review.' where id=rule.id;
     continue;
   end if;
   if (select coalesce(sum(coalesce(j.cost,j.ceiling)),0) from private.sphere_prep_jobs j where j.policy_id=rule.id)>=rule.cap then
     update private.sphere_prep_policy set issue='Project allowance used.' where id=rule.id;
     continue;
   end if;
   select * into job from private.sphere_prep_jobs where policy_id=rule.id and state='queued' and not sent limit 1 for update;
   if not found then
     for candidate in select i.source_kind,i.source_id from private.sphere_plan_items i
       join private.sphere_plan_receipts r on r.project_id=i.project_id and r.request_id=i.request_id
       where i.project_id=rule.project_id and r.created_at>=rule.starts
       and not exists(select from private.sphere_prep_jobs j where j.project_id=i.project_id and j.kind=i.source_kind and j.source_id=i.source_id)
       order by r.created_at,i.position
     loop
       snapshot:=private.sphere_prep_context(rule,candidate.source_kind,candidate.source_id);
       if snapshot is null then continue; end if;
       insert into private.sphere_prep_jobs(project_id,policy_id,kind,source_id,context_data)
        values(rule.project_id,rule.id,candidate.source_kind,candidate.source_id,snapshot) returning * into job;
       exit;
     end loop;
   end if;
   if job.id is null then continue;end if;
   select net.http_post(url:=target,body:=jsonb_build_object('job',job.id,'token',job.token),timeout_milliseconds:=140000) into dispatched;
   if dispatched is null then raise exception 'Dispatch failed'; end if;
   update private.sphere_prep_jobs set sent=true,updated=clock_timestamp() where id=job.id;
   sent_count:=sent_count+1;
  exception when others then
   update private.sphere_prep_policy set checked=clock_timestamp(),issue='Preparation scheduler failed ('||sqlstate||').' where id=rule.id;
  end;
 end loop;
 return sent_count;
end;$$;
revoke all on function private.sphere_prepare_tick(text) from public,anon,authenticated,anka_design_only,service_role;
notify pgrst,'reload schema';

-- A site freeze also prevents a shared theme release from another page.
create table private.sphere_site_freezes (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 site text not null, reason text not null, placed_by uuid, created_at timestamptz not null default clock_timestamp(),
 lifted_by uuid, lifted_at timestamptz, protected boolean not null default false
);
alter table private.sphere_site_freezes enable row level security;
revoke all on private.sphere_site_freezes from public,anon,authenticated,anka_design_only,service_role;
create unique index sphere_frozen_site on private.sphere_site_freezes(project_id,site) where lifted_at is null;

-- Preserve the prior shared-theme restriction when an existing held homepage is present.
create function private.sphere_shared_hold(p uuid,t uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from private.website_publication_targets z
  where z.project_id=p and z.id=t and (exists(select from private.sphere_site_freezes f
   where f.project_id=p and f.site=z.base_url and f.lifted_at is null)
   or exists(select from private.website_inventory_rows(z.organization_id,p) page
     where page->>'path'='/' and (page->>'url'=z.base_url or page->>'url'=z.base_url||'/')
     and private.sphere_website_state(p,(page->>'id')::uuid)='hold')))
$$;
revoke all on function private.sphere_shared_hold(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
do $patch$
declare src text:=pg_get_functiondef('private.sphere_release_context(uuid,text,uuid)'::regprocedure);
 anchor text:='stamp:=encode(sha256(convert_to(info::text,';
begin
 if strpos(src,anchor)=0 then raise exception 'Release package signature not found';end if;
 execute replace(src,anchor,$inject$
 if k='page' and base is not null and exists(select from private.sphere_site_freezes frz where frz.project_id=p and frz.site=base) then
   hold:=hold or exists(select from private.sphere_site_freezes frz where frz.project_id=p and frz.site=base and frz.lifted_at is null);
   info:=info||jsonb_build_object('hold',hold,'freeze',(select frz.id from private.sphere_site_freezes frz where frz.project_id=p and frz.site=base order by created_at desc limit 1));
 end if;
 $inject$||anchor);
end;$patch$;
create function public.sphere_site_freeze(p_project uuid,p_target uuid default null,p_reason text default null,p_lift uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare dest text;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or not exists(
   select from public.projects p join public.organization_memberships m on m.organization_id=p.organization_id
    where p.id=p_project and p.archived_at is null and m.user_id=auth.uid() and m.member_kind='team' and m.status='active' and m.role='system_owner')
 then raise insufficient_privilege;end if;
 if p_target is not null then
  select label into strict dest from private.sphere_destinations where project_id=p_project and provider='wordpress' and target_id=p_target;
  if p_lift is not null then
   update private.sphere_site_freezes set lifted_by=auth.uid(),lifted_at=clock_timestamp() where id=p_lift and lifted_at is null and not protected
    and project_id=p_project and site=dest;
   if not found then raise exception 'Refresh this site hold before proceeding.';end if;
  elsif coalesce(length(trim(p_reason)),0) between 4 and 300 then
   insert into private.sphere_site_freezes(project_id,site,reason,placed_by) values(p_project,dest,trim(p_reason),auth.uid()) on conflict do nothing;
  else raise exception 'Enter a reason for this hold.';end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'site',d.label,'target',d.target_id,'reason',f.reason,
  'shared',private.sphere_shared_hold(p_project,d.target_id))),'[]') from private.sphere_destinations d
  left join private.sphere_site_freezes f on f.site=d.label and f.project_id=d.project_id and f.lifted_at is null
  where d.project_id=p_project and d.provider='wordpress');
end;$$;
revoke all on function public.sphere_site_freeze(uuid,uuid,text,uuid) from public,anon,service_role,anka_design_only;
grant execute on function public.sphere_site_freeze(uuid,uuid,text,uuid) to authenticated;


-- sphere_website_checks
-- Extend the existing WordPress release pipeline. No assignment, grant, destination
-- or hold is changed here. Human layout evidence and server observations are distinct.
create table private.sphere_web_observations (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id),
 page_id uuid not null, target_id uuid not null, actor_id uuid not null references auth.users(id),
 package text not null, seo_version uuid not null, command_id uuid, observation jsonb not null,
 checked_at timestamptz not null default clock_timestamp()
);
create index sphere_web_observations_lookup on private.sphere_web_observations(project_id,page_id,package,checked_at desc);
alter table private.sphere_web_observations enable row level security;
revoke all on private.sphere_web_observations from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_web_details(p uuid,c uuid,s jsonb) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('organization_id',t.organization_id,'engagement_id',t.engagement_id,
   'project_id',p,'page_id',c,'shared_hold',private.sphere_shared_hold(p,t.id),'design_source',exists(select from private.website_design_publication_sources d
      where d.project_id=p and d.target_id=t.id and d.id::text=s#>>'{source,id}'),
   'recovery_request',(select to_jsonb(cmd)->>'request_id' from private.website_publication_commands cmd
       where cmd.id::text=s#>>'{command,id}'),
   'observation',(select o.observation||jsonb_build_object('id',o.id,'at',o.checked_at,'version',o.seo_version)
      from private.sphere_web_observations o where o.project_id=p and o.page_id=c and o.target_id=t.id
       and o.package=s->>'package' and o.command_id is not distinct from (s#>>'{command,id}')::uuid
      order by o.checked_at desc limit 1))
 from private.website_publication_targets t where t.id::text=s->>'target' and t.project_id=p
$$;
revoke all on function private.sphere_web_details(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

-- Preserve the original access checks and immutable request semantics.
do $patch$
declare fn text:=pg_get_functiondef('public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb)'::regprocedure);
begin
 if position('return s||jsonb_build_object(''manager''' in fn)=0
   or position('''rendered_sha256''' in fn)=0 or position('''command'',s#>>''{command,id}''' in fn)=0 then
   raise exception 'Delivery evidence contract changed';end if;
 fn:=replace(fn,'return s||jsonb_build_object(''manager''',
   'return s||case when p_kind=''page'' and granted then coalesce(private.sphere_web_details(p_project,p_card,s),''{}''::jsonb) else ''{}''::jsonb end||jsonb_build_object(''manager''');
 fn:=replace(fn,'proof:=jsonb_build_object(''note'',note,''rendered_sha256'',',$qa$
   if coalesce(p_input#>>'{preview,digest}','')!~'^[a-f0-9]{64}$'
      or p_input#>>'{preview,title}' is distinct from s#>>'{seo_fields,title}'
      or p_input#>>'{preview,description}' is distinct from s#>>'{seo_fields,description}'
      or p_input#>>'{preview,post}' is distinct from s#>>'{paired,post}'
      or p_input#>>'{preview,source}' is distinct from s#>>'{source,id}'
      or (p_input @> '{"checks":{"fonts":true},"preview":{"desktop":1440,"mobile":390,"overflow":false}}') is not true
      or octet_length((p_input->'preview')::text)>6000
      then raise exception 'Inspect this exact HTML, metadata, fonts and both viewport sizes before recording QA.';end if;
   proof:=jsonb_build_object('note',note,'preview',p_input->'preview','rendered_sha256',$qa$);
 fn:=replace(fn,'proof:=jsonb_build_object(''note'',note,''url'',s->>''url'',''command'',s#>>''{command,id}'');',$verify$
     if not exists(select from private.sphere_web_observations o where o.project_id=p_project and o.page_id=p_card
       and o.package=s->>'package' and o.target_id=target and o.command_id::text=s#>>'{command,id}'
       and o.seo_version::text=s->>'seo' and o.checked_at>clock_timestamp()-interval '24 hours'
       and o.observation @> '{"applied":true,"state":"verified","status":200}'
       and o.id::text=private.sphere_web_details(p_project,p_card,s)#>>'{observation,id}')
       then raise exception 'Verify the exact live SEO version and public page before final inspection.';end if;
     proof:=jsonb_build_object('note',note,'url',s->>'url','command',s#>>'{command,id}',
        'observation',private.sphere_web_details(p_project,p_card,s)#>>'{observation,id}');
 $verify$);
 if position('Inspect this exact HTML' in fn)=0 or position('Verify the exact live SEO' in fn)=0 then raise exception 'Missing website checks';end if;
 execute fn;
end;$patch$;

-- This capability is transaction-local and exists only inside the service gateway.
-- It changes no ordinary owner, development, design, connection or credential route.
create function private.sphere_bound_transport(o uuid,p uuid,e uuid,a uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.role()='service_role' and exists(select from private.website_publication_targets t
   where t.id::text=current_setting('anka.sphere_wordpress_target',true) and t.organization_id=o and t.project_id=p and t.engagement_id=e
    and current_setting('anka.sphere_wordpress_actor',true)=a::text
    and private.sphere_permitted(p,'wordpress',t.id,a))
$$;
revoke all on function private.sphere_bound_transport(uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

do $actors$
declare source text; prev text; replacement text;
begin
 -- These private routines are absent from a minimal, non-publishing test installation.
 if to_regprocedure('private.website_publication_actor(uuid,uuid,uuid,uuid)') is not null then
   source:=pg_get_functiondef('private.website_block_actor(uuid,uuid,uuid,uuid,boolean)'::regprocedure);
   prev:='or m.department_id=''development'') for share';
   replacement:='or m.department_id=''development'' or private.sphere_bound_transport(o,p,e,a)) for share';
   if position(prev in source)=0 then raise exception 'Website implementation guard changed';end if;
   execute replace(source,prev,replacement);
   source:=pg_get_functiondef('private.website_publication_actor(uuid,uuid,uuid,uuid)'::regprocedure);
   prev:='and role in (''system_owner'',''operations_admin'') for share';
   replacement:='and (role in (''system_owner'',''operations_admin'') or private.sphere_bound_transport(o,p,e,a)) for share';
   if position(prev in source)=0 then raise exception 'Website publication guard changed';end if;
   execute replace(source,prev,replacement);
 end if;
end;$actors$;

create function public.sphere_website_manager_command(p_project uuid,p_page uuid,p_target uuid,p_actor uuid,p_package text,
  p_operation text,p_args jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb; t private.website_publication_targets; r private.website_publication_reviews; q jsonb;
  o uuid; e uuid; a uuid:=p_actor; p uuid:=p_project; obs jsonb; req uuid; item jsonb;
begin
 if auth.role() is distinct from 'service_role' or auth.jwt()->>'client_id' is not null or
    not private.sphere_permitted(p,'wordpress',p_target,a) then raise insufficient_privilege;end if;
 select * into t from private.website_publication_targets where project_id=p and id=p_target for share;
 o:=t.organization_id; e:=t.engagement_id;
 if e is null or not exists(select from public.engagements x where x.id=e and x.organization_id=o and x.project_id=p and x.status='active')
   then raise insufficient_privilege;end if;
 s:=private.sphere_page_context(p,p_page);
 if s is null or s->>'target' is distinct from p_target::text or s->>'package' is distinct from p_package
   or s->>'approved' is distinct from 'true' or s->>'client' is distinct from 'false' or s->>'hold' is distinct from 'false'
   or s#>>'{evidence,authorize,id}' is null or s#>>'{evidence,qa,preview,digest}' is null
   or s->>'seo_matches' is distinct from 'true' or s->>'state' not in ('release','reconcile','verification','verified')
   then raise insufficient_privilege;end if;
 perform set_config('anka.sphere_wordpress_target',p_target::text,true);
 perform set_config('anka.sphere_wordpress_actor',a::text,true);
 if p_operation='get_website_publication_target' then
   if p_args->>'p_target_id' is distinct from p_target::text then raise insufficient_privilege;end if;
   return public.get_website_publication_target(o,p,e,a,p_target,null);
 elsif p_operation='read_project_wordpress_publication_password' then
   if p_args->>'p_connection_id' is distinct from t.connection_id::text then raise insufficient_privilege;end if;
   return to_jsonb(public.read_project_wordpress_publication_password(o,p,e,a,t.connection_id));
 elsif p_operation='get_website_publication_sources' or p_operation='record_website_publication_review' then
   q:=coalesce(p_args->'p_pages',p_args->'p_source_selection');
   if jsonb_array_length(q) is distinct from 1 or q#>>'{0,qa_receipt_id}' is distinct from s#>>'{source,qa}'
      or q#>>'{0,approval_id}' is distinct from s#>>'{source,approval}'
      or (q#>>'{0,source_id}' is not null and q#>>'{0,source_id}' is distinct from s#>>'{source,id}')
      then raise insufficient_privilege;end if;
   if p_operation='get_website_publication_sources' then return public.get_website_publication_sources(o,p,e,a,q);end if;
   item:=p_args#>'{p_snapshot,pages,0}';
   if s->>'state'<>'release' or jsonb_array_length(p_args#>'{p_snapshot,pages}') is distinct from 1
     or item->>'operation' is distinct from 'replace' or item->>'post_id' is distinct from s#>>'{paired,post}'
     or item->>'path' is distinct from s#>>'{paired,path}'
     or private.sphere_page_ready(p,(item->>'page_id')::uuid,p_target,(s#>>'{source,qa}')::uuid,(s#>>'{source,approval}')::uuid) is not true
     or (p_args#>>'{p_snapshot,theme_change,mode}'='replace' and
       private.sphere_shared_hold(p,p_target))
     then raise insufficient_privilege;end if;
   return public.record_website_publication_review(o,p,e,a,p_target,q,p_args->'p_snapshot',p_args->>'p_review_sha256',(p_args->>'p_request_id')::uuid);
 elsif p_operation in ('start_website_publication_command','get_website_publication_command','record_website_publication_result') then
   req:=(p_args->>'p_request_id')::uuid;
   if p_operation='start_website_publication_command' then
     select * into r from private.website_publication_reviews where id=(p_args->>'p_review_id')::uuid;
   else
     select rv.* into r from private.website_publication_reviews rv join private.website_publication_commands cmd on cmd.review_id=rv.id
      where (case when p_operation='get_website_publication_command' then to_jsonb(cmd)->>'request_id'=req::text else cmd.id=(p_args->>'p_command_id')::uuid end);
   end if;
   if r.created_by is distinct from a or r.target_id is distinct from p_target or r.kind is distinct from 'publication'
      or jsonb_array_length(r.source_selection) is distinct from 1 or r.source_selection#>>'{0,qa_receipt_id}' is distinct from s#>>'{source,qa}'
      or r.source_selection#>>'{0,approval_id}' is distinct from s#>>'{source,approval}'
      or r.created_at<(s#>>'{evidence,authorize,at}')::timestamptz
      then raise insufficient_privilege;end if;
   if p_operation='get_website_publication_command' then return public.get_website_publication_command(o,p,e,a,req);end if;
   if p_operation='record_website_publication_result' then
     return public.record_website_publication_result(o,p,e,a,(p_args->>'p_command_id')::uuid,p_args->'p_receipt',p_args->'p_remote_state');
   end if;
   perform public.sphere_wordpress_dispatch(p,a,p_target,r.id);
   return public.start_website_publication_command(o,p,e,a,r.id,p_args->>'p_review_sha256',(p_args->>'p_confirmed')::boolean,req);
 elsif p_operation='observation' then
   obs:=p_args->'observation';
   if s->>'seo' is distinct from p_args->>'version' or s#>>'{paired,post}' is distinct from p_args->>'post'
      or s->>'url' is distinct from p_args->>'url' or jsonb_typeof(obs) is distinct from 'object' or octet_length(obs::text)>4000
      then raise insufficient_privilege;end if;
   insert into private.sphere_web_observations(project_id,page_id,target_id,actor_id,package,seo_version,command_id,observation)
    values(p,p_page,p_target,a,p_package,(s->>'seo')::uuid,(s#>>'{command,id}')::uuid,obs);
   return 'true'::jsonb;
 end if;
 raise insufficient_privilege;
end;$$;
revoke all on function public.sphere_website_manager_command(uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_website_manager_command(uuid,uuid,uuid,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';

-- A manager attaches reviewed plain text to an existing Sales draft.
-- Sales retains its audience, consent, approval and suppression checks. No recipient data enters Team.
alter table private.sphere_publishers drop constraint sphere_publishers_provider_check;
alter table private.sphere_publishers add constraint sphere_publishers_provider_check check(provider in ('wordpress','facebook','manual','reach'));
alter view private.sphere_destinations rename to sphere_non_email_destinations;
create view private.sphere_destinations as
 select * from private.sphere_non_email_destinations
 union all select distinct project_id,'reach',md5(project_id::text||':'||sender)::uuid,sender from sales_private.reach_campaigns;
revoke all on private.sphere_destinations from public,authenticated,anka_design_only,anon,service_role;

create table private.sphere_email_links(
 campaign uuid primary key references sales_private.reach_campaigns(id), project_id uuid not null references public.projects(id),
 kind text not null, source uuid not null, version_id uuid not null, revision int not null, brand text not null,
 manager uuid not null, linked_at timestamptz not null default clock_timestamp(),
 scheduler uuid, authorized_at timestamptz, authorized_time timestamptz, authorized_zone text,
 reviewed_at timestamptz, reviewed_by uuid, outcomes jsonb,
 unique(project_id,kind,source)
);
create table private.sphere_reach_heartbeat(org_id uuid primary key,last_seen timestamptz not null, branded boolean not null);
alter table private.sphere_email_links enable row level security;
alter table private.sphere_reach_heartbeat enable row level security;
revoke all on private.sphere_email_links,private.sphere_reach_heartbeat from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_email_version(p uuid,k text,s uuid) returns uuid language sql stable set search_path='' as $$
 select b.version_id from private.project_work_briefs b join private.work_content_versions v on v.id=b.version_id and v.project_id=p
 where b.project_id=p and b.source_kind=k and b.source_id=s and b.ready and b.version_id=b.approved_version and b.version_id=b.copy_approved_version
 and b.approved_by is not null and b.change_target is null and not coalesce((b.detail->>'needs_design')::boolean,false)
 and b.approved_design_version is null and length(trim(v.body)) between 1 and 32000
 and exists(select from private.marketing_activity_details a where a.project_id=p and a.record_kind=k and a.record_id=s and a.channel='email')
 and exists(select from public.projects j join lateral private.project_work_sources(j.organization_id,j.id,true,true) x on true
    where j.id=p and j.archived_at is null and x.kind=k and x.id=s)
 and private.sphere_blocker(p,k,s) is null
$$;
revoke all on function private.sphere_email_version(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_email_current(c sales_private.reach_campaigns,l private.sphere_email_links) returns boolean
 language sql stable set search_path='' as $$
 select coalesce(c.id=l.campaign and c.revision=l.revision and c.project_id=l.project_id and c.approved_revision=c.revision
 and l.authorized_time=c.due_at and l.authorized_zone=c.zone and l.authorized_at is not null
 and l.version_id=private.sphere_email_version(l.project_id,l.kind,l.source)
 and private.sphere_permitted(c.project_id,'reach',md5(c.project_id::text||':'||c.sender)::uuid,l.scheduler,l.authorized_at)
 and c.body=(select body from private.work_content_versions where id=l.version_id and project_id=l.project_id),false)
$$;
revoke all on function private.sphere_email_current(sales_private.reach_campaigns,private.sphere_email_links) from public,anon,authenticated,anka_design_only,service_role;
create function private.sphere_email_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare l private.sphere_email_links;
begin
 select * into l from private.sphere_email_links where campaign=new.id;
 if not found then return new; end if;
 if new.project_id<>l.project_id then raise exception 'Linked campaigns cannot move projects.'; end if;
 if new.state='scheduled' then
  if private.sphere_email_current(new,l) is not true or auth.uid() is distinct from l.scheduler then
   raise exception 'Use the approved email assignment in Team to schedule this exact revision.' using errcode='42501';
  end if;
 end if;
 return new;
end;$$;
revoke all on function private.sphere_email_guard() from public;
create trigger sphere_reach_guard before update on sales_private.reach_campaigns for each row execute function private.sphere_email_guard();

create function public.sphere_email(p_project uuid,p_kind text,p_source uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); org uuid; ver uuid; copy_text text; name text;
 c sales_private.reach_campaigns; l private.sphere_email_links; zone_name text; planned timestamptz;
 report jsonb; total int; permit boolean;
begin
 select organization_id into org from private.sphere_eligible_managers where project_id=p_project and user_id=actor;
 if org is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null or not exists(
 select from private.marketing_activity_details where project_id=p_project and organization_id=org and record_kind=p_kind and record_id=p_source and channel='email')
 then raise insufficient_privilege; end if;
 if p_action<>'read' then perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0)); end if;
 ver:=private.sphere_email_version(p_project,p_kind,p_source);
 select * into l from private.sphere_email_links where project_id=p_project and kind=p_kind and source=p_source;
 if p_action<>'read' then
  if ver is null or ver is distinct from (p_input->>'version')::uuid then raise exception 'Review the current plain-text version first.'; end if;
  select * into strict c from sales_private.reach_campaigns where id=(p_input->>'campaign')::uuid and org_id=org and project_id=p_project for update;
  permit:=private.sphere_permitted(p_project,'reach',md5(p_project::text||':'||c.sender)::uuid,actor);
  if not permit or (l.campaign is not null and c.id<>l.campaign) then raise insufficient_privilege; end if;
  if p_action='link' and c.state='draft' and l.version_id=ver and l.revision=c.revision then null;
  elsif c.revision is distinct from (p_input->>'revision')::int then raise exception 'Refresh the current Sales revision.';
  elsif p_action='link' and c.state in ('draft','cancelled','blocked') then
   name:=trim(p_input->>'brand');
   if coalesce(length(name),0) not between 2 and 100 or name ~ '[[:cntrl:]]' then raise exception 'Confirm the brand display name.'; end if;
   select body into strict copy_text from private.work_content_versions where id=ver and project_id=p_project;
   update sales_private.reach_campaigns set body=copy_text,revision=revision+1,state='draft',approved_revision=null,approved_by=null,
    due_at=null,zone=null,attempt=null,provider_id=null,reason=null,updated_at=clock_timestamp() where id=c.id returning * into c;
   insert into private.sphere_email_links(campaign,project_id,kind,source,version_id,revision,brand,manager)
    values(c.id,p_project,p_kind,p_source,ver,c.revision,name,actor)
    on conflict(project_id,kind,source) do update set version_id=ver,revision=c.revision,brand=name,manager=actor,
      linked_at=clock_timestamp(),scheduler=null,authorized_at=null,authorized_time=null,authorized_zone=null;
  elsif p_action='schedule' and c.state='approved' and l.revision=c.revision and l.version_id=ver then
   zone_name:=p_input->>'zone';
   if not exists(select from pg_timezone_names tz where tz.name=zone_name) then raise exception 'Choose a time zone.'; end if;
   planned:=(p_input->>'local_time')::timestamp at time zone zone_name;
   if planned is null or planned<=now() or extract(isodow from planned at time zone 'America/Chicago')>5
     or planned at time zone zone_name<>(p_input->>'local_time')::timestamp or
     cardinality(sales_private.reach_eligible(org,c.audience)) is distinct from cardinality(c.audience) then
     raise exception 'Review consent, time zone and weekday.'; end if;
   update private.sphere_email_links set authorized_time=planned,authorized_zone=zone_name,authorized_at=clock_timestamp(),scheduler=actor where campaign=c.id;
   update sales_private.reach_campaigns set state='scheduled',due_at=planned,zone=zone_name,updated_at=clock_timestamp() where id=c.id;
  elsif p_action='cancel' and c.state in ('approved','scheduled','preparing') and l.campaign=c.id then
   update sales_private.reach_campaigns set state='cancelled',attempt=null,updated_at=clock_timestamp() where id=c.id;
  elsif p_action='verify' and c.state='accepted' and l.revision=c.revision and l.version_id=ver and l.reviewed_at is null then
   total:=(p_input->>'delivered')::int+(p_input->>'bounced')::int;
   if (p_input->>'delivered')::int<0 or (p_input->>'bounced')::int<0 or total is distinct from cardinality(c.audience) or
      coalesce(length(trim(p_input->>'report')),0) not between 5 and 250 then raise exception 'Record a complete delivery report and its reference.'; end if;
   report:=jsonb_build_object('delivered',(p_input->>'delivered')::int,'bounced',(p_input->>'bounced')::int,'report',trim(p_input->>'report'));
   update private.sphere_email_links set outcomes=report,reviewed_at=clock_timestamp(),reviewed_by=actor where campaign=c.id;
  else raise exception 'Refresh the assignment and check Sales approval.'; end if;
  return public.sphere_email(p_project,p_kind,p_source);
 end if;
 return jsonb_build_object('version',ver,'link',to_jsonb(l),'worker',(select last_seen from private.sphere_reach_heartbeat where org_id=org and branded),
 'campaigns',coalesce((select jsonb_agg(jsonb_build_object('id',z.id,'title',z.title,'subject',z.subject,'sender',z.sender,
 'state',z.state,'revision',z.revision,'count',cardinality(z.audience),'due',z.due_at,'reason',z.reason,
 'allowed',private.sphere_permitted(p_project,'reach',md5(p_project::text||':'||z.sender)::uuid,actor)) order by z.updated_at desc)
 from sales_private.reach_campaigns z where z.org_id=org and z.project_id=p_project and (z.id=l.campaign or
 (l.campaign is null and z.state='draft' and not exists(select from private.sphere_email_links x where x.campaign=z.id)))),'[]'));
end;$$;
revoke all on function public.sphere_email(uuid,text,uuid,text,jsonb) from public,authenticated,anon,service_role;
grant execute on function public.sphere_email(uuid,text,uuid,text,jsonb) to anka_design_only;


CREATE OR REPLACE FUNCTION public.sales_reach_worker(org uuid, op text, tick timestamp with time zone, input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare link private.sphere_email_links; c sales_private.reach_campaigns; addresses text[]; used_daily int; used_monthly int; unique_monthly int;
  today date=(tick at time zone 'America/Chicago')::date; token uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0));
  if op='claim' then
    insert into private.sphere_reach_heartbeat values(org,clock_timestamp(),coalesce(input->>'protocol'='team-v1',false))
      on conflict(org_id) do update set last_seen=excluded.last_seen,branded=excluded.branded;
    update sales_private.reach_campaigns set state='blocked',reason='Preparation interrupted. Review before retrying.'
      where org_id=org and state='preparing' and started_at<tick-interval '15 minutes';
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state='scheduled' and z.due_at<=tick
      order by z.due_at,z.id limit 1 for update;
    if not found then return '{}'; end if;
    token=gen_random_uuid();
    update sales_private.reach_campaigns set state='preparing',attempt=token,started_at=tick,updated_at=tick where id=c.id;
  elsif op='reconcile' then
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state in ('sending','unknown') and z.provider_id is not null
      and z.started_at<=tick-interval '2 minutes' order by z.updated_at,z.id limit 1;
    if not found then return '{}';end if;
    update sales_private.reach_campaigns set updated_at=tick where id=c.id;
    return jsonb_build_object('id',c.id,'attempt',c.attempt,'provider_id',c.provider_id);
  else
    token=(input->>'attempt')::uuid;
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.id=(input->>'id')::uuid and z.attempt=token for update;
    if not found then return '{"state":"inactive"}';end if;
  end if;
  if op='settle' and c.state in ('sending','unknown') then
    if coalesce(input->>'state','') not in ('accepted','unknown') then raise exception 'Unsupported receipt';end if;
    update sales_private.reach_dispatches set state=input->>'state' where attempt=token;
    update sales_private.reach_campaigns set state=input->>'state',updated_at=tick where id=c.id;
    return jsonb_build_object('state',input->>'state');
  end if;
  if op not in ('claim','dispatch','block') or (op<>'claim' and c.state<>'preparing') then return '{"state":"inactive"}'; end if;
  select * into link from private.sphere_email_links where campaign=c.id;
  if found and op in ('claim','dispatch') and
     (input->>'protocol' is distinct from 'team-v1' or private.sphere_email_current(c,link) is not true
      or (op='dispatch' and input->>'brand' is distinct from link.brand)) then
    update sales_private.reach_campaigns set state='blocked',reason='Review the team worker, release grant, schedule and exact approved version.' where id=c.id;
    return '{"state":"blocked"}';
  end if;
  addresses=sales_private.reach_eligible(org,c.audience);
  if op='block' or c.approved_revision is distinct from c.revision or extract(isodow from today)>5 or cardinality(addresses)<>cardinality(c.audience) then
    update sales_private.reach_campaigns set state='blocked',reason=case when op='block' then 'Provider preparation or audience verification failed.'
      else 'Schedule, approval or consent changed. Review before sending.' end,updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  if op='claim' then return jsonb_build_object('id',c.id,'attempt',token,'brand',link.brand,'title',c.title,'subject',c.subject,'body',c.body,'sender',c.sender,'addresses',addresses,'revision',c.revision); end if;
  select coalesce(sum(cardinality(d.addresses)) filter(where (d.instant at time zone 'America/Chicago')::date=today),0),
         coalesce(sum(cardinality(d.addresses)),0) into used_daily,used_monthly from sales_private.reach_dispatches d where d.org_id=org
         and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp);
  select count(distinct email) into unique_monthly from (select unnest(addresses) email union all select unnest(d.addresses)
    from sales_private.reach_dispatches d where d.org_id=org and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp)) recipients;
  if used_daily+cardinality(addresses)>500 or used_monthly+cardinality(addresses)>3500 or unique_monthly>500
    or input->'addresses' is distinct from to_jsonb(addresses) or nullif(input->>'provider_id','') is null then
    update sales_private.reach_campaigns set state='blocked',reason='Sending limit or approved audience mismatch.',updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  insert into sales_private.reach_dispatches values(token,c.id,org,c.revision,addresses,tick,input->>'provider_id','sending');
  update sales_private.reach_campaigns set state='sending',provider_id=input->>'provider_id',started_at=tick,updated_at=tick where id=c.id;
  return '{"state":"sending"}';
end $function$;


alter function private.sphere_execution_state(uuid,text,uuid) rename to sphere_non_email_state;
create function private.sphere_execution_state(p_project uuid,p_kind text,p_source uuid) returns text
language plpgsql stable set search_path='' as $$
declare c sales_private.reach_campaigns; l private.sphere_email_links;
begin
 if not exists(select from private.marketing_activity_details where project_id=p_project and record_kind=p_kind and record_id=p_source and channel='email') then
  return private.sphere_non_email_state(p_project,p_kind,p_source);end if;
 select * into l from private.sphere_email_links where project_id=p_project and kind=p_kind and source=p_source;
 if l.campaign is null then return 'email';end if;
 select * into c from sales_private.reach_campaigns where id=l.campaign;
 if c.state in ('unknown','sending','blocked') then return 'reconcile';end if;
 if l.revision is distinct from c.revision or l.version_id is distinct from private.sphere_email_version(p_project,p_kind,p_source) then return 'stale';end if;
 if c.state='accepted' then return case when l.reviewed_at is null then 'verification' else 'verified' end;end if;
 if c.state in ('scheduled','preparing') then return 'scheduled';end if;
 return 'email';
end;$$;
revoke all on function private.sphere_execution_state(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Reconciliation is a disposition of a source, never a rewrite or deletion of the original.
create table private.sphere_dispositions(
 id bigint generated always as identity primary key, project_id uuid not null references public.projects(id),
 kind text not null, source uuid not null, fingerprint text not null, actor uuid not null,
 decision text not null check(decision in ('linked','excluded','open')), reason text not null,
 related_kind text, related_id uuid, saved_at timestamptz not null default clock_timestamp()
);
create index sphere_disposition_latest on private.sphere_dispositions(project_id,kind,source,id desc);
alter table private.sphere_dispositions enable row level security;
revoke all on private.sphere_dispositions from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_mark_sources(p uuid,cards jsonb) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(case when c->>'item_type' in ('legacy','inventory') then c||jsonb_build_object(
 'fingerprint',md5(c::text),'review',case when d.fingerprint=md5(c::text) and (d.decision<>'linked' or exists(
  select from jsonb_array_elements(cards) other where other->>'kind'=d.related_kind and other->>'id'=d.related_id::text
  and other->>'item_type' not in ('legacy','inventory'))) then to_jsonb(d) end) else c end order by n),'[]')
 from jsonb_array_elements(cards) with ordinality a(c,n)
 left join lateral (select * from private.sphere_dispositions x where x.project_id=p and x.kind=c->>'kind' and x.source=(c->>'id')::uuid order by id desc limit 1) d on true
$$;
revoke all on function private.sphere_mark_sources(uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;
create function public.sphere_reconcile(p_project uuid,p_kind text,p_source uuid,p_input jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare cards jsonb; c jsonb; last_id bigint; decision_ text:=p_input->>'decision'; note text:=trim(p_input->>'reason');
begin
 if auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null or not exists(
  select from private.sphere_eligible_managers where project_id=p_project and user_id=auth.uid()) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text||p_source::text,1));
 select v->'cards' into strict cards from jsonb_array_elements(public.my_team_queue()) v where v->>'project_id'=p_project::text and (v->'lanes')?'manager';
 select x into strict c from jsonb_array_elements(cards) x where x->>'kind'=p_kind and x->>'id'=p_source::text and x->>'item_type' in ('legacy','inventory');
 select max(id) into last_id from private.sphere_dispositions where project_id=p_project and kind=p_kind and source=p_source;
 if c->>'fingerprint' is distinct from p_input->>'fingerprint' or (c#>>'{review,id}')::bigint is distinct from (p_input->>'previous')::bigint
   or coalesce(length(note),0) not between 4 and 600 then raise exception 'Refresh the source and record a reason.'; end if;
 if decision_='linked' and not exists(select from jsonb_array_elements(cards) x where x->>'kind'=p_input->>'kind'
  and x->>'id'=p_input->>'id' and x->>'item_type' not in ('inventory','legacy')) then raise insufficient_privilege;end if;
 insert into private.sphere_dispositions(project_id,kind,source,fingerprint,actor,decision,reason,related_kind,related_id)
 values(p_project,p_kind,p_source,c->>'fingerprint',auth.uid(),decision_,note,
 case when decision_='linked' then p_input->>'kind' end,case when decision_='linked' then (p_input->>'id')::uuid end);
end;$$;
revoke all on function public.sphere_reconcile(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sphere_reconcile(uuid,text,uuid,jsonb) to anka_design_only;

create function public.sphere_context_status(p_project uuid) returns text language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or auth.uid() is null or
  not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege;end if;
 return coalesce((select case when not exists(select from auth.sessions s where s.user_id=g.user_id and s.oauth_client_id=g.client_id
    and (s.not_after is null or s.not_after>now())) then 'reconnect' when g.can_save then 'drafts' else 'read' end
  from private.hybrid_oauth_grants g join public.projects p on p.id=g.project_id and p.organization_id=g.organization_id and p.archived_at is null
  where g.user_id=auth.uid() and g.project_id=p_project and g.revoked_at is null order by g.updated_at desc limit 1),'unselected');
end;$$;
revoke all on function public.sphere_context_status(uuid) from public,anon,anka_design_only,service_role;
grant execute on function public.sphere_context_status(uuid) to authenticated;


-- Only recheck or retain existing provider jobs. The worker has no generation endpoint.
create table private.sphere_media_checks(
 job_id uuid primary key, project_id uuid not null references public.projects(id), attempt int not null, token uuid,
 checked timestamptz not null, result text not null
);
alter table private.sphere_media_checks enable row level security;
revoke all on private.sphere_media_checks from public,anon,authenticated,anka_design_only,service_role;
create function private.sphere_media_tick(ref text) returns int language plpgsql security definer set search_path='' as $$
declare rec record; challenge uuid; n integer:=0;
begin
 if ref is null or ref !~ '^[a-z0-9]{20}$' then raise invalid_parameter_value;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('sphere-media-check',0)) then return 0;end if;
 for rec in select j.id,s.project_id from private.design_media_generation_jobs j join private.project_designer_selections s
  on j.quote_id=s.quote_id and j.operation_key=s.operation_key and j.actor_id=s.actor_id and s.accepted_at is not null
  left join private.sphere_media_checks m on m.job_id=j.id
  where j.created_at>now()-interval '1 day' and j.status in ('provider_pending','provider_completed','outcome_unknown')
   and (j.status<>'outcome_unknown' or j.provider_receipt->>'requestId' is not null)
   and (m.job_id is null or (m.attempt<24 and m.checked<now()-interval '4 minutes'))
  order by m.checked nulls first,j.created_at limit 8
 loop
  challenge:=gen_random_uuid();
  insert into private.sphere_media_checks values(rec.id,rec.project_id,1,challenge,clock_timestamp(),'queued')
    on conflict(job_id) do update set attempt=sphere_media_checks.attempt+1,token=challenge,checked=clock_timestamp(),result='queued';
  perform net.http_post(url:='https://'||ref||'.supabase.co/functions/v1/sphere-media-refresh',
    body:=jsonb_build_object('job',rec.id,'token',challenge),timeout_milliseconds:=105000);
  n:=n+1;
 end loop;
 return n;
end;$$;
revoke all on function private.sphere_media_tick(text) from public,authenticated,anon,service_role,anka_design_only;
create function public.sphere_media_claim(p_job uuid,p_token uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare proj uuid; actor uuid; ctx jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 update private.sphere_media_checks set token=null,result='checking' where job_id=p_job and token=p_token and checked>now()-interval '3 minutes' returning project_id into proj;
 if proj is null then raise insufficient_privilege;end if;
 select actor_id into strict actor from private.design_media_generation_jobs where id=p_job and status in ('provider_pending','provider_completed','outcome_unknown');
 ctx:=public.project_designer_media(actor,jsonb_build_object('project_id',proj,'job_id',p_job,'action','refresh'));
 if ctx->>'job_id' is distinct from p_job::text or ctx->>'operation_key' is null then raise insufficient_privilege;end if;
 return ctx||jsonb_build_object('actor',actor);
end;$$;
revoke all on function public.sphere_media_claim(uuid,uuid) from public,authenticated,anon,anka_design_only;
grant execute on function public.sphere_media_claim(uuid,uuid) to service_role;
create function public.sphere_project_health(p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid;
begin
 select organization_id into org from private.sphere_eligible_managers where project_id=p_project and user_id=auth.uid();
 if org is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'destinations',coalesce((select jsonb_agg(jsonb_build_object('label',d.label,'provider',d.provider,'target',d.target_id,
     'granted',exists(select from private.sphere_publishers g where g.project_id=p_project and g.provider=d.provider and g.target_id=d.target_id
       and private.sphere_permitted(p_project,g.provider,g.target_id,g.manager_id))))
    from private.sphere_destinations d where d.project_id=p_project),'[]'),
  'media',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'state',j.status,'since',j.created_at,'checks',coalesce(m.attempt,0),
    'last',m.checked,'attention',j.status in ('provider_failed','safety_refused','outcome_unknown') or j.created_at<now()-interval '30 minutes'))
     from private.design_media_generation_jobs j join private.project_designer_selections s
      on j.quote_id=s.quote_id and j.operation_key=s.operation_key and j.actor_id=s.actor_id and s.accepted_at is not null
     left join private.sphere_media_checks m on m.job_id=j.id where s.project_id=p_project and j.organization_id=org
      and j.status<>'ready' and j.created_at>now()-interval '30 days'),'[]'));
end;$$;
revoke all on function public.sphere_project_health(uuid) from public,anon,authenticated,service_role;
grant execute on function public.sphere_project_health(uuid) to anka_design_only;


CREATE OR REPLACE FUNCTION public.my_team_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 project jsonb; p uuid; org uuid; card jsonb; cards jsonb; designs jsonb; result jsonb:='[]'; manager boolean;
 k text; s uuid; i private.sphere_plan_items; item_type text; next_owner uuid; blocker jsonb; stage text; task uuid;
begin
 for project in select * from jsonb_array_elements(private.sphere_queue_v1()) loop
   p:=(project->>'project_id')::uuid;
   select organization_id into strict org from public.projects where id=p and archived_at is null;
   manager:=(project->'lanes')?'manager';
   cards:='[]'; designs:='[]';
   for card in select * from jsonb_array_elements(project->'cards') loop
     k:=card->>'kind'; s:=(card->>'id')::uuid;
     select * into i from private.sphere_plan_items where project_id=p and source_kind=k and source_id=s;
     select task_id into task from private.design_assignment_sources where project_id=p and source_kind=k and source_id=s;
     item_type:=coalesce(i.item_type,case
       when k in ('page','guideline_general') and card->>'copy_number' is null and card->>'revision'='0' and task is null then 'inventory'
       when k in ('project_task','engagement_work_item') then 'activity'
       else k end);
     if item_type='inventory' then
       if manager then cards:=cards||jsonb_build_array(card||'{"item_type":"inventory"}'::jsonb); end if;
       continue;
     end if;
     blocker:=private.sphere_blocker(p,k,s);
     next_owner:=private.sphere_next_owner(p,k,s);
     stage:=private.sphere_execution_state(p,k,s);
     if card->>'designer' is not null and not exists(
        select from private.project_design_queue_members g join public.organization_memberships m on m.user_id=g.user_id and m.organization_id=org
         join auth.users u on u.id=m.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
        where g.project_id=p and g.user_id=(card->>'designer')::uuid and m.status='active' and m.role='contributor'
           and m.member_kind='team' and m.department_id='design'
     ) then card:=card||'{"designer":null,"designer_name":null,"designer_removed":true}'::jsonb; end if;
     cards:=cards||jsonb_build_array(card||jsonb_build_object(
       'email_activity',exists(select from private.marketing_activity_details e where e.project_id=p and e.record_kind=k and e.record_id=s and e.channel='email'),
       'item_type',item_type,'brief',i.brief,'public_activity',exists(
         select from private.marketing_activity_details d where d.project_id=p and d.record_kind=k and d.record_id=s and d.channel='social'
       ),'depends_kind',i.depends_kind,'depends_id',i.depends_id,
       'needs_design',coalesce((card->>'needs_design')::boolean,i.needs_design),
       'calendar_date',case when item_type='activity' then card->>'calendar_date' end,
       'dependency',blocker,'execution_state',stage,'design_task',task,
       'next_owner',next_owner,'next_owner_name',(select f.full_name from public.profiles f where f.id=next_owner)));
   end loop;
   if manager then cards:=private.sphere_mark_sources(p,cards||private.sphere_unmapped(p,org,cards)); end if;
   for card in select * from jsonb_array_elements(project->'designs') loop
     k:=card->>'kind'; s:=(card->>'id')::uuid;
     blocker:=private.sphere_blocker(p,k,s);
     if card->>'source_id' is not null then
       k:=card->>'source_kind'; s:=(card->>'source_id')::uuid;
       blocker:=coalesce(blocker,private.sphere_blocker(p,k,s));
       card:=card||jsonb_build_object('next_owner',private.sphere_next_owner(p,k,s));
     end if;
     designs:=designs||jsonb_build_array(card||jsonb_build_object('dependency',blocker));
   end loop;
   result:=result||jsonb_build_array(project||jsonb_build_object('cards',cards,'designs',designs));
 end loop;
 return result;
end;$function$;

CREATE OR REPLACE FUNCTION public.sphere_plan(p_project uuid, p_action text, p_input jsonb DEFAULT '{}'::jsonb, p_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 actor uuid:=auth.uid(); org uuid; project public.projects; previous private.sphere_plan_receipts;
 receipt_result jsonb; first_day date; last_day date; item jsonb; result jsonb:='[]'; scope_map jsonb:='{}'; activation jsonb;
 svc record; scope_id uuid; scope_status text; command jsonb; engagement uuid;
 pos integer:=0; dependency integer; dep jsonb; source uuid; kind text; typ text; title text;
 owner_id uuid; review_id uuid; due date; event_day date; priority text; slug text; channel text; brief text;
begin
 if auth.role() is distinct from 'anka_design_only' or actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 select m.organization_id into org from private.active_team_managers m
 join public.project_manager_bindings b on b.organization_id=m.organization_id and b.user_id=m.user_id
 where m.user_id=actor and b.project_id=p_project and b.status='active' for share;
 if not found then raise insufficient_privilege; end if;
 select * into project from public.projects p where p.id=p_project and p.organization_id=org and p.archived_at is null;
 if not found then raise insufficient_privilege; end if;
 if p_action='list' then
   return jsonb_build_object('type',project.engagement_type,'status',project.status,
    'writers',coalesce((select jsonb_agg(to_jsonb(w) order by w.name,w.id) from private.team_copy_owners(org,p_project) w),'[]'),
    'reviewers',coalesce((select jsonb_agg(jsonb_build_object('id',b.user_id,'name',coalesce(nullif(f.full_name,''),u.email)))
      from public.project_manager_bindings b join private.active_team_managers m using(organization_id,user_id)
      join auth.users u on u.id=b.user_id left join public.profiles f on f.id=b.user_id
      where b.organization_id=org and b.project_id=p_project and b.status='active'),'[]'),
    'services',(select jsonb_agg(jsonb_build_object('id',s.code,'name',s.label,'scope_name',c.name,'available',
     s.service_id is not null and (sc.id is null or sc.status='active'),'status',sc.status,'scope_id',sc.id) order by s.code)
     from private.sphere_services(org) s left join public.service_catalog c on c.id=s.service_id left join public.project_service_scopes sc on sc.project_id=p_project
      and sc.organization_id=org and sc.service_id=s.service_id),
    'pages',coalesce((select jsonb_agg(jsonb_build_object('id',r->'id','title',coalesce(nullif(r->>'title',''),r->>'path'),
      'slug',r->>'path','planned',exists(select from private.team_work_plan a where a.project_id=p_project and a.source_kind='page'
       and a.source_id=(r->>'id')::uuid)) order by r->>'path') from private.website_inventory_rows(org,p_project) r),'[]'),
    'periods',coalesce((select jsonb_agg(jsonb_build_object('start',a.period_start,'end',a.period_end,
      'renewal',a.input->>'renewal','request_id',a.request_id) order by a.period_start desc)
       from private.sphere_plan_receipts a where a.project_id=p_project and a.period_start is not null),'[]'),
    'plans',coalesce((select jsonb_agg(a.result||jsonb_build_object('input',a.input) order by a.created_at desc)
      from private.sphere_plan_receipts a where a.project_id=p_project),'[]'));
 end if;
 if p_action is distinct from 'apply' or p_request is null or jsonb_typeof(p_input) is distinct from 'object'
    or octet_length(p_input::text)>262144 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,3192));
 select * into project from public.projects p where p.id=p_project and p.organization_id=org and p.archived_at is null for update;
 if not found or not private.bound_marketing_manager(org,p_project,actor) then raise insufficient_privilege; end if;
 select * into previous from private.sphere_plan_receipts where request_id=p_request;
 if found then
   if (previous.actor,previous.project_id,previous.input) is distinct from (actor,p_project,p_input)
     then raise exception 'Plan request already used. Reopen the original plan.' using errcode='23505'; end if;
   return previous.result;
 end if;

 if jsonb_typeof(p_input->'items') is distinct from 'array' or jsonb_array_length(p_input->'items') not between 1 and 50
    or jsonb_typeof(p_input->'services') is distinct from 'array' or jsonb_array_length(p_input->'services') not between 1 and 4
    or length(trim(coalesce(p_input->>'objectives',''))) not between 1 and 4000
    or length(coalesce(p_input->>'exclusions',''))>4000
    or not exists(select from pg_timezone_names z where z.name=p_input->>'timezone') then
   raise exception 'Check the objective, services, timezone and assignments (1 to 50 per plan).' using errcode='22023';
 end if;
 if project.engagement_type='retainer' then
   first_day:=(p_input->>'period_start')::date; last_day:=(p_input->>'period_end')::date;
   if first_day is null or last_day is null or not isfinite(first_day) or not isfinite(last_day) or last_day<first_day
    or coalesce(p_input->>'renewal','') not in ('manual','pause') then raise exception 'Set retainer dates and renewal choice.';end if;
   select * into previous from private.sphere_plan_receipts r where r.project_id=p_project
    and r.period_start<=last_day and r.period_end>=first_day;
   if found then
     if previous.input-'activate'=p_input-'activate' then return previous.result; end if;
     raise exception 'Overlapping retainer period. Reopen the saved work.' using errcode='23505';
   end if;
 elsif p_input ?| array['period_start','period_end','renewal'] then raise exception 'Only retainers have periods.'; end if;

 if project.status='planning' and p_input->'activate'='true'::jsonb then
   activation:=public.marketing_manager_projects('activate',p_request,p_project);
 end if;
 if not exists(select from public.projects p where p.id=p_project and p.organization_id=org and p.status='active') then
   raise exception 'Confirm activation before applying this plan.';
 end if;
 if project.engagement_type='internal' then
   if project.client_id is not null or exists(select from public.engagements e where e.project_id=p_project) then
     raise exception 'Internal projects cannot have client bindings.'; end if;
 else
   select e.id into strict engagement from public.engagements e
    join public.agency_clients a on a.id=e.client_id and a.organization_id=e.organization_id
    join public.clients c on c.id=a.canonical_client_id and c.organization_id=a.organization_id
    join public.brands b on b.id=e.brand_id and b.client_id=a.id and b.organization_id=e.organization_id
    where e.project_id=p_project and e.organization_id=org and e.status='active'
      and a.canonical_client_id=project.client_id and b.status='active' and a.status in ('active','prospect')
      and c.status in ('active','lead') for share of e,a,b,c;
 end if;
 -- Call the existing N2 commands under the verified manager identity. Never
 -- silently resume paused scopes or select unapproved proposed services.
 for svc in select s.*,q.quantity,q.last_due from private.sphere_services(org) s
   join (select x->>'service' code,count(*)::integer quantity,max((x->>'due')::date) last_due
     from jsonb_array_elements(p_input->'items') x group by 1) q using(code) order by s.code
 loop
   if svc.service_id is null or not ((p_input->'services') ? svc.code) then raise exception 'Service setup is missing for %.',svc.label; end if;
   select sc.id,sc.status into scope_id,scope_status from public.project_service_scopes sc
     where sc.organization_id=org and sc.project_id=p_project and sc.service_id=svc.service_id for update;
   if not found then
     command:=public.change_project_service_scope(org,p_project,gen_random_uuid(),'add',null,svc.service_id,
       trim(p_input->>'objectives'),coalesce(p_input->>'exclusions',''),svc.quantity,actor,first_day,svc.last_due);
     scope_id:=(command->>'scope_id')::uuid;
     perform public.change_project_service_scope(org,p_project,gen_random_uuid(),'activate',scope_id,
       p_expected_revision=>(command->>'revision')::bigint);
   elsif scope_status<>'active' then raise exception 'Resolve the existing % service status before adding work.',svc.label;
   end if;
   scope_map:=scope_map||jsonb_build_object(svc.code,scope_id);
 end loop;
 if exists(select from jsonb_array_elements_text(p_input->'services') code where (scope_map ? code) is not true) then
   raise exception 'Every selected service needs a matching assignment.'; end if;

 insert into private.sphere_plan_receipts(project_id,actor,request_id,input,result,period_start,period_end)
 values(p_project,actor,p_request,p_input,'{}',first_day,last_day);
 for item in select value from jsonb_array_elements(p_input->'items') loop
   typ:=item->>'type'; title:=trim(item->>'title'); brief:=coalesce(item->>'brief','');
   owner_id:=nullif(item->>'assignee','')::uuid;
   review_id:=coalesce(nullif(item->>'review_owner','')::uuid,actor);
   priority:=coalesce(item->>'priority','normal'); due:=(item->>'due')::date;
   channel:=case when typ='activity' then coalesce(item->>'channel','social') end;
   event_day:=case when typ='activity' then coalesce((item->>'event_date')::date,due) else due end;
   if not exists(select from private.sphere_services(org) s where s.code=item->>'service' and s.item_type=typ)
     or coalesce(length(title),0) not between 1 and 160 or length(brief)>4000 or due is null
     or not isfinite(due) or not isfinite(event_day) or event_day<due or due<first_day or event_day>last_day
     or priority not in ('normal','high','urgent') or channel not in ('social','content','email') or (channel='email' and (engagement is null or coalesce((item->>'needs_design')::boolean,true)))
     or (item?'needs_design' and jsonb_typeof(item->'needs_design') is distinct from 'boolean') then
     raise exception 'Check type, title, deadline, period and channel for assignment %.',pos+1 using errcode='22023';
   end if;
   if (owner_id is not null and not exists(select from private.team_copy_owners(org,p_project) w where w.id=owner_id))
     or not private.bound_marketing_manager(org,p_project,review_id) then raise insufficient_privilege; end if;
   dependency:=(item->>'depends_on')::integer;
   if dependency<0 or dependency>=pos then raise exception 'Choose an earlier assignment as the prerequisite.' using errcode='22023'; end if;
   dep:=result->dependency;
   source:=gen_random_uuid();
   if typ='page' then
     kind:='page';
     if nullif(item->>'page_id','') is not null then
       source:=(item->>'page_id')::uuid;
       select coalesce(nullif(r->>'title',''),r->>'path') into title from private.website_inventory_rows(org,p_project) r
         where r->>'id'=source::text;
       if not found then raise exception 'Choose a page from this project.' using errcode='42501'; end if;
       if exists(select from private.team_work_plan a where a.project_id=p_project and a.source_kind='page' and a.source_id=source)
         or exists(select from private.project_work_briefs b where b.project_id=p_project and b.source_kind='page' and b.source_id=source)
         then raise exception 'Page already has work. Open the existing assignment.' using errcode='23505';end if;
     else
       slug:=trim(item->>'slug');
       if coalesce(length(slug),0) not between 1 and 120 or slug!~'^[A-Za-z0-9_./-]+$' or slug like '%//%' or slug~'(^|/)[.]{1,2}(/|$)'
          then raise exception 'Use a relative page path without query, fragment or traversal.' using errcode='22023'; end if;
       slug:='/'||lower(trim(both '/' from slug));
       if exists(select from private.website_inventory_rows(org,p_project) r where lower(trim(both '/' from r->>'path'))=trim(both '/' from slug))
         then raise exception 'Page path is already registered. Select the existing page.' using errcode='23505';end if;
       insert into private.website_manual_pages(id,project_id,organization_id,page_path,title,intended_url,page_state,brief,organic_mode,targets,revision,updated_by)
         values(source,p_project,org,slug,title,'','new',brief,'undecided','[]',1,actor);
     end if;
   else
     kind:='project_task';
     insert into public.tasks(id,organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status,due_date,description,priority)
       values(source,org,p_project,actor,actor,case when typ='activity' then 'marketing' else 'content' end,owner_id,title,
        'ready',event_day,brief,case when priority='normal' then 'medium' else priority end);
     if typ='activity' and engagement is not null then
       insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel,draft_deadline)
         values(org,p_project,engagement,kind,source,'team:'||source,channel,due);
     end if;
     if dep->>'kind'='project_task' then
       insert into public.task_dependencies(organization_id,project_id,task_id,depends_on_task_id,created_by)
        values(org,p_project,source,(dep->>'id')::uuid,actor);
     end if;
   end if;
   insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,
     brief,needs_design,review_owner,channel,depends_kind,depends_id)
    values(p_project,kind,source,typ,p_request,pos,(scope_map->>(item->>'service'))::uuid,brief,
     coalesce((item->>'needs_design')::boolean,typ<>'task'),review_id,channel,dep->>'kind',(dep->>'id')::uuid);
   perform public.set_team_work_plan(p_project,kind,source,owner_id,due,priority,0);
   result:=result||jsonb_build_array(jsonb_build_object('kind',kind,'id',source,'title',title,'type',typ));
   pos:=pos+1;
 end loop;
 receipt_result:=jsonb_build_object('request_id',p_request,'project_id',p_project,'items',result,'services',scope_map,'activation',activation);
 update private.sphere_plan_receipts set result=receipt_result where request_id=p_request;
 return receipt_result;
end;$function$;

CREATE OR REPLACE FUNCTION public.hybrid_oauth_api_guard()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       coalesce(current_setting('request.path',true),'') not in ('/rpc/my_project_design_queues','/rpc/design_card_workspace','/rpc/my_project_work_roles','/rpc/project_role_work',
        '/rpc/marketing_manager_projects','/rpc/project_work_members','/rpc/my_team_queue','/rpc/set_team_work_plan','/rpc/sphere_plan',
        '/rpc/team_work_collaboration','/rpc/sphere_private_draft','/rpc/sphere_handoffs','/rpc/team_work_unread','/rpc/team_marketing_delivery','/rpc/sphere_delivery_evidence',
        '/rpc/sphere_recurrence','/rpc/sphere_results','/rpc/sphere_prepare','/rpc/sphere_site_library','/rpc/sphere_email','/rpc/sphere_project_health','/rpc/sphere_reconcile') then
      raise insufficient_privilege;
    end if;
  elsif auth.uid() is not null and exists(
    select 1 from auth.users u where u.id=auth.uid() and u.raw_app_meta_data->>'workspace_scope'='design'
  ) then
    raise exception 'Refresh your design workspace session' using errcode='42501';
  elsif auth.jwt()->>'client_id' is not null or auth.role()='hybrid_mcp' then
    if auth.role()<>'hybrid_mcp' or coalesce(current_setting('request.path',true),'') not in
      ('/rpc/hybrid_mcp_context','/rpc/save_hybrid_work_draft','/rpc/hybrid_wordpress_draft_scope') then
      raise insufficient_privilege;
    end if;
  end if;
end;
$function$;

-- Existing pg_cron installation. No organizations, project IDs, sessions or credentials are seeded.
do $register$
declare ref text:=current_setting('app.settings.project_ref',true);
begin
 if to_regnamespace('cron') is not null then
  perform cron.schedule('sphere-recurring-work','*/10 * * * *','set local role service_role; select private.sphere_recurrence_tick(); reset role;');
  if coalesce(ref,'') ~ '^[a-z0-9]{20}$' then
   perform cron.schedule('sphere-approved-preparation','2-59/10 * * * *',format('select private.sphere_prepare_tick(%L);',ref));
   perform cron.schedule('sphere-workshop-recovery','*/5 * * * *',format('select private.sphere_media_tick(%L);',ref));
  end if;
 end if;
end;$register$;

notify pgrst,'reload schema';

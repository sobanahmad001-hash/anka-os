-- Keep ownership preference only while the owner still has a live, ready browser.
-- The claim and bridge path still rechecks all existing eligibility conditions.
do $guard$
begin
 if (select md5(prosrc) from pg_proc where oid='sales_private.incoming_offer(sales_private.incoming_calls,uuid)'::regprocedure)
    is distinct from '1499c6105663ae66f1f908b95477ca16' then raise exception 'Incoming routing changed. Reconcile before installing.'; end if;
end $guard$;

CREATE OR REPLACE FUNCTION sales_private.incoming_offer(c sales_private.incoming_calls, who uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select c.ended is null and c.greeting is null and c.picked is null and now()<c.ring_until
 and not (who=any(c.declined)) and sales_private.voice_allowed(c.org,who)
 and (now()>=c.owner_until or who=c.initial_owner
      or not exists(select from sales_private.incoming_presence p join sales_private.phone_sessions s
        on s.agent=p.agent and s.org=p.org
        where p.org=c.org and p.agent=c.initial_owner and p.seen>now()-interval '24 seconds'
          and s.state='Ready' and s.expires>now()))
 and (c.contact is not null or sales_private.operator_role(c.org,who) in ('manager','admin'))
 and not exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 and not exists(select from sales_private.incoming_calls where picked=who and ended is null and started>now()-interval '4 hours')
$function$
;

create table sales_private.manager_goals (
 org uuid not null references public.organizations(id) on delete cascade,
 agent uuid not null references auth.users(id) on delete cascade,
 daily_calls integer check(daily_calls between 1 and 1000),
 revision integer not null default 1,
 changed_by uuid not null,
 changed_at timestamptz not null default now(),
 primary key(org,agent)
);
alter table sales_private.manager_goals enable row level security;
revoke all on sales_private.manager_goals from public,anon,authenticated,anka_sales_only;

create function public.sales_manager_goal(company uuid,member uuid,calls integer,expected integer)
returns integer language plpgsql security definer set search_path='' as $fn$
declare lvl text=sales_private.customer_role(company); saved integer;
begin
 if lvl not in ('admin','manager') or public.sales_role(company) is distinct from lvl
    or not exists(select from sales_private.contact_agents(company) a where a.id=member
      and sales_private.business_role(company,a.id)='rep') then raise insufficient_privilege; end if;
 if expected=0 then
  insert into sales_private.manager_goals(org,agent,daily_calls,changed_by)
  values(company,member,calls,auth.uid()) on conflict do nothing returning revision into saved;
 else
  update sales_private.manager_goals set daily_calls=calls,revision=revision+1,changed_by=auth.uid(),changed_at=now()
  where org=company and agent=member and revision=expected returning revision into saved;
 end if;
 if saved is null then raise exception 'Target changed. Refresh and check again.' using errcode='40001'; end if;
 return saved;
end $fn$;

create function public.sales_manager_ops(company uuid,days integer default 1)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare lvl text=sales_private.customer_role(company); actor uuid=auth.uid(); result jsonb;
 today_start timestamptz=date_trunc('day',now(),'Asia/Karachi');
 since_at timestamptz=today_start-make_interval(days=>days-1);
begin
 if lvl not in ('admin','manager') or public.sales_role(company) is distinct from lvl
   then raise insufficient_privilege; end if;
 if days is null or days not in (1,7,30) then raise invalid_parameter_value; end if;
 with team as materialized (
  select * from sales_private.ib_team(company)
 ), contacts as materialized (
  select r.id,r.owner_id,r.name from public.sales_records r
  where r.organization_id=company and r.kind='contact' and not r.archived
   and not exists(select from sales_private.contact_inactivity x where x.contact=r.id and x.restored_at is null)
 ), dials as materialized (
  -- One provider attempt per id, regardless of later linking or activity creation.
  select v.id,v.agent,v.started,v.dialed is not null dial,
   v.dialed is not null and v.answered is not null answered,v.quick_id is not null quick,
   v.dialed is null and v.stopped is not null failed,false legacy
  from sales_private.voice_attempt v where v.org=company and v.started>=since_at and v.started<=now()
  union all
  select a.id,a.author_id,a.occurred_at,true,
   coalesce(a.details->>'outcome'='completed' and a.details->>'duration_seconds' ~ '^[1-9][0-9]*$',false),
   false,false,true from public.sales_activities a join public.sales_records r on r.id=a.record_id
   where r.organization_id=company and a.occurred_at between since_at and now() and a.kind='Call'
    and a.details->>'source'='CallHippo' and a.details->>'direction' in ('out','outgoing')
    and not exists(select from sales_private.voice_attempt v where v.id=a.id and v.org=company)
 ), calls as (
  select agent,count(*) filter(where dial) dials,count(*) filter(where answered) answers,
   count(*) filter(where dial and quick) quick,count(*) filter(where failed) failed,
   count(*) filter(where legacy) legacy,count(*) filter(where dial and started>=today_start) today
  from dials group by agent
 ), promises as materialized (
  select t.id,r.id contact,r.name,t.assignee_id agent,t.due_at due,
   exists(select from public.sales_activities a where a.record_id=r.id and a.id is distinct from t.activity_id
    and a.occurred_at>coalesce(src.occurred_at,t.due_at) and a.occurred_at<=now()
    and a.kind in ('Note','Call','Email','Meeting') and coalesce(a.details->>'outcome','') not in ('missed','Missed call'))
   or exists(select from sales_private.voice_attempt v left join sales_private.quick_targets q on q.id=v.quick_id and q.org=v.org
    where v.org=company and (v.contact=r.id or q.linked=r.id) and v.id is distinct from t.activity_id
    and v.dialed>coalesce(src.occurred_at,t.due_at)) newer
  from public.sales_tasks t join contacts r on r.id=t.record_id
  left join public.sales_activities src on src.id=t.activity_id and src.record_id=t.record_id
  where t.completed_at is null and (t.work_type='promise' or
    (t.work_type='task' and sales_private.sales_category(sales_private.business_outcome(src.details))='promise'))
 ), missed as (
  select distinct on (coalesce(c.callback_task::text,nullif(c.caller,''),c.id::text))
   c.id,c.contact,c.started,c.caller,c.reviewed_at,c.callback_task,t.assignee_id agent
  from sales_private.incoming_calls c left join public.sales_tasks t on t.id=c.callback_task
  where c.org=company and c.ended is not null and c.connected is null
   and ((t.id is not null and t.completed_at is null) or (c.callback_task is null and c.reviewed_at is null))
  order by coalesce(c.callback_task::text,nullif(c.caller,''),c.id::text),c.started desc,c.id
 ), followups as (
  select p.id,p.contact,p.name,p.agent,p.due,p.newer,'Promise' kind from promises p where p.due<=now()
  union all
  select m.id,r.id,r.name,m.agent,m.started,
   exists(select from sales_private.voice_attempt v where v.org=company and v.dialed>m.started
    and (v.destination=m.caller or v.contact=m.contact))
   or exists(select from sales_private.incoming_calls c where c.org=company and c.caller=m.caller and c.connected>m.started),
   'Callback' from missed m left join contacts r on r.id=m.contact
 ), meetings as materialized (
  select m.* from sales_private.sales_meetings m join contacts r on m.contact=r.id where m.org=company
    and (m.business_pipeline is null or lvl='admin' or 'manage'=any(sales_private.business_rights(company,m.business_pipeline,actor)))
 ), members as (
  select uid from team union select agent from calls union select booked_by from meetings where accepted_at between since_at and now()
 ), agents as (
  select u.uid id,coalesce(t.label,'Former contributor') label,t.tier,
   coalesce(c.dials,0) dials,coalesce(c.answers,0) answers,coalesce(c.quick,0) quick,
   coalesce(c.failed,0) failed,coalesce(c.legacy,0) legacy,coalesce(c.today,0) today,
   (select count(*) from meetings m where m.booked_by=u.uid and m.accepted_at between since_at and now()) accepted,
   (select count(*) from contacts r where r.owner_id=u.uid) workload,
   (select count(*) from promises p where p.agent=u.uid) promises,
   (select count(*) from sales_private.call_reviews v where v.org=company and v.operator_id=u.uid
     and v.confirmed and v.insight is not null and v.consent_at between since_at and now()) reviews,
   case when s.expires>now() then s.state else 'Offline' end phone,
   coalesce(s.expires>now() and s.state='Ready' and h.seen>now()-interval '24 seconds',false) listening,
   coalesce(t.tier='rep' and sales_private.business_role(company,u.uid)='rep',false) eligible,
   g.daily_calls goal,coalesce(g.revision,0) revision,p.city,p.sector,p.generation_state region,p.enabled,p.normal_limit allowance
  from members u left join team t on t.uid=u.uid left join calls c on c.agent=u.uid
  left join sales_private.manager_goals g on g.org=company and g.agent=u.uid
  left join sales_private.acquisition_policies p on p.org_id=company and p.agent_id=u.uid
  left join sales_private.phone_sessions s on s.org=company and s.agent=u.uid
  left join sales_private.incoming_presence h on h.org=company and h.agent=u.uid
 )
 select jsonb_build_object(
  'asOf',now(),'since',since_at,'role',lvl,
  'team',coalesce((select jsonb_agg(to_jsonb(a) order by a.label,a.id) from agents a),'[]'),
  'queue',coalesce((select jsonb_agg(to_jsonb(f) order by f.newer,f.due,f.id) from followups f),'[]'),
  'inbound',(select jsonb_build_object('total',count(*),'connected',count(connected),
   'missed',count(*) filter(where ended is not null and connected is null))
   from sales_private.incoming_calls where org=company and started between since_at and now()),
  'calendar',(select jsonb_build_object('pending',count(*) filter(where state='pending'),
    'review',count(*) filter(where state='accepted' and (ends<now() or calendar_state='declined')),
    'upcoming',count(*) filter(where state='accepted' and ends>=now() and calendar_state is distinct from 'declined'))
    from meetings),
  'booking',coalesce((select case when credential is null then 'Disconnected' when enabled then 'Enabled' else 'Paused' end
    from sales_private.organizer where org=company),'Disconnected'),
  'mailbox',exists(select from sales_private.agent_mailboxes where org_id=company and actor_id=actor
    and connected_at is not null and not reconnect),
  'voice',sales_private.voice_allowed(company,actor),
  'people',case when company=private.people_org() then private.people_availability(actor) end,
  'unassigned',(select count(*) from contacts where owner_id is null),
  'review',(select count(*) from sales_private.prospects where org_id=company and state='review'),
  'ready',(select count(*) from sales_private.prospects where org_id=company and state='ready'),
  'businesses',coalesce((select jsonb_agg(jsonb_build_object('name',b.name,'deals',coalesce((
    select jsonb_agg(jsonb_build_object('state',s.outcome,'amount',d.details->>'amount','currency',d.details->>'currency',
      'due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),
      'close',d.details->>'expected close date'))
    from public.sales_records d join public.sales_stages s on s.id=d.stage_id and s.pipeline_id=b.id
    where d.organization_id=company and not d.archived and d.kind='deal'
    and exists(select from meetings m where m.deal=d.id and m.business_pipeline=b.id and m.state='held')
   ),'[]')) order by b.name,b.id) from public.sales_pipelines b where b.organization_id=company
    and (lvl='admin' or 'manage'=any(sales_private.business_rights(company,b.id,actor)))),'[]')
 ) into result;
 return result;
end $fn$;

revoke all on function public.sales_manager_goal(uuid,uuid,integer,integer),public.sales_manager_ops(uuid,integer) from public,anon;
grant execute on function public.sales_manager_goal(uuid,uuid,integer,integer),public.sales_manager_ops(uuid,integer) to authenticated,anka_sales_only;

-- Internal appointments are independent of contact activity and the client pipeline.
create table sales_private.team_series (
 id uuid primary key, org uuid not null, author uuid not null, host uuid not null,
 title text not null check (length(title) between 1 and 100 and title !~ '[[:cntrl:]<>]'),
 members uuid[] not null, starts timestamptz[] not null, days int[] not null,
 minutes int not null check(minutes between 5 and 120),
 state text not null default 'draft' check(state in ('draft','active','cancelling','cancelled')),
 link text check(link ~ '^https://meet[.]google[.]com/[a-z-]+$'),
 changed_by uuid not null, changed_at timestamptz not null default now(),
 lease uuid, locked_until timestamptz, created_at timestamptz not null default now()
);
create index team_series_org on sales_private.team_series(org,created_at);
create table sales_private.team_minutes (
 series uuid not null references sales_private.team_series,
 occurrence timestamptz not null, notes text not null check(length(notes)<=4000),
 attendance jsonb not null, editor uuid not null, updated timestamptz not null default now(), revision int not null default 1, primary key(series,occurrence)
);
create table sales_private.team_actions (
 id uuid primary key, series uuid not null references sales_private.team_series,
 occurrence timestamptz not null, title text not null check(length(title) between 1 and 240),
 assigned uuid not null, due date not null, author uuid not null, created_at timestamptz not null default now(),
 completed timestamptz, completed_by uuid
);
create index team_action_series on sales_private.team_actions(series);
alter table sales_private.team_actions enable row level security;
alter table sales_private.team_minutes enable row level security;
alter table sales_private.team_series enable row level security;
revoke all on sales_private.team_series,sales_private.team_minutes,sales_private.team_actions
 from public,anon,authenticated,anka_sales_only,service_role;

create function sales_private.team_roster(company uuid)
returns table(uid uuid,label text,address text)
language sql stable security definer set search_path='' as $$
 select u.id,coalesce(nullif(trim(p.sales_name),''),nullif(trim(f.full_name),''),split_part(u.email,'@',1)),
 lower(trim(u.email))
 from (select i.user_id from sales_private.invitations i where i.organization_id=company
 union select a.user_id from public.sales_access a where a.organization_id=company) a
 join auth.users u on u.id=a.user_id
 left join sales_private.personal_profiles p on p.org=company and p.actor=u.id
 left join public.profiles f on f.id=u.id
 where sales_private.business_role(company,u.id) in ('manager','rep')
 and u.email_confirmed_at is not null and u.email ~ '^[^ @,;]+@[^ @,;]+[.][^ @,;]+$'
 and lower(u.email)<>'info@ankasphere.com'
$$;
create function sales_private.team_scheduler(company uuid,person uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from sales_private.organizer c where c.org=company and c.address='info@ankasphere.com'
 and sales_private.business_role(company,c.actor)='admin' and (c.actor=person or (
 sales_private.business_role(company,person)='manager' and exists(
 select from sales_private.calendar_delegates d where d.org=company and d.member=person
 and 'manage'=any(sales_private.business_rights(company,d.pipeline,person))))))
$$;
revoke all on function sales_private.team_roster(uuid),sales_private.team_scheduler(uuid,uuid)
 from public,anon,authenticated,anka_sales_only,service_role;

-- The provider calls this through the authenticated Calendar handler only.
-- The handler supplies actor and organization. Credentials never enter meeting payloads.
create function public.sales_team_provider(operation text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 o uuid=(payload->>'org')::uuid; a uuid=(payload->>'actor')::uuid; sid uuid=(payload->>'series')::uuid;
 c sales_private.organizer; s sales_private.team_series; guests text[]; people uuid[]; weekdays int[];
 stamp timestamp; moments timestamptz[]; n int; span int; conflict timestamptz;
begin
 if not sales_private.team_scheduler(o,a) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended('team-series:'||o::text,0));
 select * into strict c from sales_private.organizer where org=o;
 if operation='teamCreate' then
  if not c.enabled then raise exception 'Calendar sending is paused.'; end if;
  stamp=(payload->>'start')::timestamp;
  span=(payload->>'minutes')::int;
  n=(payload->>'count')::int;
  if stamp is null or stamp is distinct from date_trunc('minute',stamp)
    or (stamp at time zone 'Asia/Karachi')<=now() or (stamp at time zone 'Asia/Karachi')>now()+interval '1 year'
    or n is null or n not between 1 and 60 or span is null or span not between 5 and 120
    then raise exception 'Choose a future Pakistan time within one year, 5–120 minutes and 1–60 meetings.';end if;
  weekdays=array(select distinct v::int from jsonb_array_elements_text(payload->'days') v order by 1);
  if not (extract(isodow from stamp)::int=any(weekdays)) or not (weekdays <@ array[1,2,3,4,5,6,7]) then
   raise exception 'Choose a start date that falls on a selected day.';end if;
  moments=array(select t at time zone 'Asia/Karachi' from generate_series(stamp,stamp+interval '420 days',interval '1 day') t
   where extract(isodow from t)::int=any(weekdays) order by t limit n);
  people=array(select distinct v::uuid from jsonb_array_elements_text(payload->'members') v order by 1);
  if cardinality(people) not between 1 and 100 or (a<>c.actor and not a=any(people))
    or exists(select from unnest(people) x where not exists(select from sales_private.team_roster(o) r where r.uid=x))
    then raise exception 'Select active Sales members and include yourself as manager.';end if;
  select t into conflict from unnest(moments) t where exists(
    select from sales_private.sales_meetings m where m.org=o and m.closer=c.actor and
    (m.state='accepted' or (m.state='pending' and (m.hold_until is null or m.hold_until>now() or m.calendar_state='sending'))) and
    ((m.starts<t+make_interval(mins=>span) and m.ends>t)
      or (m.change_start<t+make_interval(mins=>span) and m.change_start+interval '30 minutes'>t)))
    or exists(select from sales_private.team_series q,unnest(q.starts) x where q.org=o and
     q.state in ('active','cancelling','draft') and x<t+make_interval(mins=>span) and x+make_interval(mins=>q.minutes)>t)
    order by t limit 1;
  if found then raise exception 'Sales calendar conflict on % PKT. Check team drafts and existing appointments.',conflict at time zone 'Asia/Karachi'; end if;
  insert into sales_private.team_series(id,org,author,host,title,members,starts,days,minutes,changed_by)
   values(sid,o,a,c.actor,trim(payload->>'title'),people,moments,weekdays,span,a);
 end if;
 select * into strict s from sales_private.team_series where id=sid and org=o for update;
 if s.host<>c.actor or (s.author<>a and c.actor<>a) then raise insufficient_privilege; end if;
 if operation in ('teamFinish','teamRelease','teamDiscard') then
  if s.lease is null or s.lease is distinct from (payload->>'lease')::uuid then raise exception 'Refresh this meeting.';end if;
  if operation='teamDiscard' and s.state='draft' then
   delete from sales_private.team_series where id=sid;
   return '{}'::jsonb;
  end if;
  if operation='teamFinish' then
   if s.state='draft' and nullif(payload->>'link','') is null then raise exception 'Meet link missing.';end if;
   update sales_private.team_series set state=case when s.state='cancelling' then 'cancelled' else 'active' end,
    link=case when s.state='draft' then payload->>'link' end,changed_by=a,changed_at=now() where id=sid;
  end if;
  update sales_private.team_series set lease=null,locked_until=null where id=sid;
  return jsonb_build_object('saved',operation='teamFinish');
 end if;
 if s.locked_until>now() then raise exception 'Update in progress. Refresh in two minutes.'; end if;
 if operation='teamCancel' and s.state<>'cancelled' then
  s.state='cancelling';
 elsif operation in ('teamCreate','teamRetry') and s.state='draft' and c.enabled then
  if s.starts[1]<=now() then raise exception 'Start time passed. Cancel this draft and choose a new time.';end if;
  guests=array(select address from sales_private.team_roster(o) where uid=any(s.members) order by uid);
  if cardinality(guests)<>cardinality(s.members) then raise exception 'Team changed. Cancel this draft and select active staff.';end if;
 else raise exception 'Refresh the calendar before continuing.';end if;
 update sales_private.team_series set state=s.state,lease=gen_random_uuid(),locked_until=now()+interval '2 minutes',
   changed_by=a,changed_at=now() where id=sid returning * into s;
 return jsonb_build_object('id',s.id,'title',s.title,'minutes',s.minutes,'starts',s.starts,
  'days',s.days,'guests',guests,'lease',s.lease,'published',s.link is not null);
end $$;
revoke all on function public.sales_team_provider(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_team_provider(text,jsonb) to service_role;

-- Staff can see their own invitations, shared minutes and assigned actions.
-- The organizer can supervise all series. Attendance is private to the chair.
create function sales_private.team_workspace(company uuid,cmd text,input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 a uuid=auth.uid(); lvl text=sales_private.customer_role(company);
 c sales_private.organizer; chair boolean=sales_private.team_scheduler(company,a);
 sid uuid=(input->>'series')::uuid; at_time timestamptz=(input->>'occurrence')::timestamptz;
 s sales_private.team_series; assigned_to uuid; marks jsonb=input->'attendance'; rev int; roster jsonb;
begin
 if cmd='role' then return to_jsonb(lvl);end if;
 select * into c from sales_private.organizer where org=company;
 if cmd in ('list','day') then
  if cmd='list' and chair then
   select jsonb_agg(jsonb_build_object('id',r.uid,'label',r.label,'email',r.address) order by r.label,r.uid)
   into roster from sales_private.team_roster(company) r;
  end if;
  return jsonb_build_object('chair',chair,'owner',coalesce(a=c.actor,false),'enabled',coalesce(c.enabled,false),
   'roster',coalesce(roster,'[]'::jsonb),'series',coalesce((
    select jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'state',q.state,'starts',q.starts,'minutes',q.minutes,
     'link',case when q.state='active' then q.link end,'manage',chair and a in (q.author,c.actor),
     'members',case when cmd='list' and chair and a in (q.author,c.actor) then q.members end,
     'minutesLog',case when cmd='list' then (select jsonb_agg(jsonb_build_object('at',m.occurrence,
      'notes',m.notes,'revision',m.revision,'attendance',case when chair and a in (q.author,c.actor) then m.attendance end))
      from sales_private.team_minutes m where m.series=q.id) end,
     'tasks',(select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'at',t.occurrence,'assigned',t.assigned,
       'due',t.due,'done',t.completed is not null) order by t.due,t.created_at)
       from sales_private.team_actions t where t.series=q.id and
       (t.assigned=a or (cmd='list' and chair and a in (q.author,c.actor))) and (cmd='list' or t.completed is null)))
     order by q.created_at desc)
    from sales_private.team_series q where q.org=company and
     ((chair and a in (q.author,c.actor)) or (a=any(q.members) and (q.state='active' or (q.state='cancelled' and q.starts[1]<=q.changed_at))))
     and (cmd='list' or (q.state='active' and q.starts[cardinality(q.starts)]+make_interval(mins=>q.minutes)>now())
       or exists(select from sales_private.team_actions t where t.series=q.id and t.assigned=a and t.completed is null))
     ),'[]'::jsonb));
 end if;
 select * into strict s from sales_private.team_series where org=company and id=sid for update;
 if cmd='done' then
  update sales_private.team_actions t set completed=now(),completed_by=a
   where t.series=s.id and t.id=(input->>'task')::uuid and t.completed is null
    and (t.assigned=a or (chair and a in (s.author,c.actor)));
  if not found then raise insufficient_privilege;end if;
  return '{}'::jsonb;
 end if;
 if not chair or (a<>s.author and a<>c.actor) or s.state<>'active' or at_time is null
   or not (at_time=any(s.starts)) or at_time>now() then raise insufficient_privilege; end if;
 if cmd='minutes' then
  if jsonb_typeof(marks) is distinct from 'object' or exists(select from jsonb_each_text(marks) x
    where not (x.key::uuid=any(s.members)) or x.value is null or x.value not in ('Present','Late','Absent'))
   then raise exception 'Check the attendance list.';end if;
  rev=(input->>'revision')::int;
  if rev=0 then
   insert into sales_private.team_minutes(series,occurrence,notes,attendance,editor)
   values(sid,at_time,trim(input->>'notes'),marks,a) on conflict do nothing;
  else
   update sales_private.team_minutes set notes=trim(input->>'notes'),attendance=marks,revision=revision+1,editor=a,updated=now()
   where series=sid and occurrence=at_time and revision=rev;
  end if;
  if not found then raise exception 'These notes changed. Refresh before editing.'; end if;
 elsif cmd='assign' then
  assigned_to=(input->>'assigned')::uuid;
  if assigned_to is null or not (assigned_to=any(s.members))
    or not exists(select from sales_private.team_roster(company) where uid=assigned_to)
    or (input->>'due')::date < (now() at time zone 'Asia/Karachi')::date then
   raise exception 'Choose an active participant and a current due date.';end if;
  insert into sales_private.team_actions(id,series,occurrence,title,assigned,due,author)
   values((input->>'key')::uuid,sid,at_time,trim(input->>'title'),assigned_to,(input->>'due')::date,a)
   on conflict(id) do nothing;
 else raise insufficient_privilege;end if;
 return '{}'::jsonb;
end $$;
revoke all on function sales_private.team_workspace(uuid,text,jsonb) from public,anon,service_role;
grant execute on function sales_private.team_workspace(uuid,text,jsonb) to authenticated,anka_sales_only;
create function public.sales_team_workspace(company uuid,cmd text,input jsonb default '{}') returns jsonb
language sql security invoker set search_path=''
return sales_private.team_workspace(company,cmd,input);
revoke all on function public.sales_team_workspace(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.sales_team_workspace(uuid,text,jsonb) to authenticated,anka_sales_only;

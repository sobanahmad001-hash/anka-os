-- Only the internal organization participates. Independent one-time authorization
-- is required in OS and at the source. The service cannot request a new link.
set local lock_timeout='5s';
create table private.people_connectors(
 source text primary key check(source in ('hrm','diversify')), digest bytea unique not null,
 observed timestamptz, received timestamptz
);
create table private.people_links(
 source text references private.people_connectors,kind text check(kind in ('account','task')),
 target uuid, remote text, pending bytea unique, expires timestamptz, actor uuid not null,
 state jsonb, observed timestamptz, started timestamptz not null default now(),
 primary key(source,kind,target), unique(source,kind,remote),
 check(source='diversify' or kind='account'),
 check((remote is null)=(pending is not null))
);
create table private.people_history(
 id bigint generated always as identity primary key, actor uuid not null,
 source text not null,kind text not null,target uuid not null, action text not null,
 stamp timestamptz not null default now()
);
alter table private.people_connectors enable row level security;
alter table private.people_links enable row level security;
alter table private.people_history enable row level security;
revoke all on private.people_connectors,private.people_history,private.people_links from public,anon,authenticated,anka_design_only,anka_sales_only;
create function private.people_org() returns uuid language sql stable set search_path='' as $$
 select id from public.organizations where slug='anka-sphere' and status='active' and id='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
$$;
create function private.people_roster() returns table(uid uuid,person text,sphere text,sales text,dept text) language sql stable set search_path='' as $$
 with ids as (
  select user_id from public.organization_memberships where organization_id=private.people_org() and member_kind='team'
  union select user_id from sales_private.invitations where organization_id=private.people_org()
  union select user_id from public.sales_access where organization_id=private.people_org()
 )
 select u.id,coalesce(nullif(btrim(f.full_name),''),u.email)::text,
 (case when m.status='active' then m.role::text else m.status::text end),
 coalesce(i.access_level::text,case when m.status='active' then a.access_level::text end),m.department_id::text
 from ids join auth.users u on u.id=ids.user_id and u.deleted_at is null
 left join public.profiles f on f.id=u.id
 left join public.organization_memberships m on m.organization_id=private.people_org() and m.user_id=u.id and m.member_kind='team'
 left join sales_private.invitations i on i.organization_id=private.people_org() and i.user_id=u.id
 left join public.sales_access a on a.organization_id=private.people_org() and a.user_id=u.id
$$;
create function private.people_work() returns table(id uuid,project uuid,label text,stage text,worker uuid,closed boolean,changed timestamptz,due date) language sql stable set search_path='' as $$
 select w.id,w.project_id,w.title::text,w.status::text,w.assignee_id,w.status::text in ('done','cancelled'),w.updated_at,w.due_date::date
 from public.work_items w join public.projects p on p.id=w.project_id and p.archived_at is null
 where w.organization_id=private.people_org() and p.organization_id=w.organization_id and w.deleted_at is null
 union all
 select t.id,t.project_id,t.title::text,t.status::text,t.assigned_to,t.status::text in ('done','cancelled'),t.updated_at,t.due_date::date
 from public.tasks t join public.projects p on p.id=t.project_id and p.archived_at is null
 where t.organization_id=private.people_org() and p.organization_id=t.organization_id and t.archived_at is null
$$;
create function private.people_counts(who uuid) returns jsonb language sql stable set search_path='' as $$
 with work as (select * from private.people_work() where worker=who),
 sales as (select t.completed_at from public.sales_tasks t join public.sales_records r on t.record_id=r.id
   where r.organization_id=private.people_org() and not r.archived and t.assignee_id=who),
 business as (select (now() at time zone 'Asia/Karachi')::date d)
 select jsonb_build_object('sphere',(select count(*) from work where not closed),
  'planned',(select count(*) from private.team_work_plan a join public.projects p on p.id=a.project_id
    where a.assignee=who and p.archived_at is null and p.organization_id=private.people_org()),
  'sales',(select count(*) from sales where completed_at is null),
  'meetings',(select count(*) from sales_private.sales_meetings where org=private.people_org() and closer=who
    and starts>=now() and state not in ('cancelled','canceled','completed')),
  'closed',(select count(*) from work,business where stage='done' and (changed at time zone 'Asia/Karachi')::date=d)
     +(select count(*) from sales,business where (completed_at at time zone 'Asia/Karachi')::date=d))
$$;
-- Unlinked people retain existing behavior. Stale or incomplete verified links need cover.
create function private.people_availability(who uuid,d date default (now() at time zone 'Asia/Karachi')::date)
 returns text language sql stable set search_path='' as $$
 select coalesce((select case
   when observed is null or observed<now()-interval '20 minutes' then 'stale'
   when state->>'status' is distinct from 'active' or state->>'employment'='outside' then 'inactive'
   when exists(select from jsonb_array_elements(state->'away') a where d between (a->>0)::date and (a->>1)::date and a->>2='full') then 'away'
   when exists(select from jsonb_array_elements(state->'away') a where d between (a->>0)::date and (a->>1)::date) then 'partial'
   when state->>'employment' is distinct from 'active' then 'check dates'
   else 'available' end from private.people_links where source='hrm' and kind='account' and target=who and remote is not null),'unlinked')
$$;
create or replace function private.sphere_solo_writer(p uuid) returns uuid
language sql stable set search_path='' as $$
 select case when count(*)=1 then (array_agg(w.id))[1] end
 from public.projects j join public.organizations o on o.id=j.organization_id and o.slug='anka-sphere'
 cross join lateral private.delivery_writers(j.organization_id,p) w
 join auth.users u on u.id=w.id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 where j.id=p and j.archived_at is null and not exists(
  select from private.active_team_managers a where a.user_id=w.id)
 and private.people_availability(w.id) in ('unlinked','available')
$$;
-- Preserve published work, ongoing drafts and previous owners. Block new assignments
-- to confirmed unavailable staff without moving deals or cancelling meetings.
create function private.people_cover() returns trigger language plpgsql security definer set search_path='' as $$
declare who uuid; prior uuid; org uuid;
begin
 if tg_table_name='sales_records' then
   org:=new.organization_id;who:=new.owner_id;
   if tg_op='UPDATE' then prior:=old.owner_id;end if;
   if new.archived or new.kind<>'contact' then return new;end if;
 elsif tg_table_name='team_work_plan' then
   select organization_id into org from public.projects where id=new.project_id;
   who:=new.assignee;if tg_op='UPDATE' then prior:=old.assignee;end if;
 elsif tg_table_name='tasks' then
   org:=new.organization_id;who:=new.assigned_to;if tg_op='UPDATE' then prior:=old.assigned_to;end if;
 else
   org:=new.organization_id;who:=new.assignee_id;if tg_op='UPDATE' then prior:=old.assignee_id;end if;
 end if;
 if org=private.people_org() and who is not null and who is distinct from prior and
    private.people_availability(who) in ('away','inactive') then
   raise exception 'Team member unavailable. Choose cover or keep the item in review.' using errcode='23514';
 end if;
 return new;
end $$;
create trigger people_contact before insert or update of owner_id on public.sales_records for each row execute function private.people_cover();
create trigger people_task before insert or update of assigned_to on public.tasks for each row execute function private.people_cover();
create trigger people_item before insert or update of assignee_id on public.work_items for each row execute function private.people_cover();
create trigger people_plan before insert or update of assignee on private.team_work_plan for each row execute function private.people_cover();

create function public.anka_people_exchange(p_source text,p_observed timestamptz,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 key text:=current_setting('request.headers',true)::jsonb->>'x-anka-people';
 c private.people_connectors; l private.people_links; rec jsonb; kind_key text; result jsonb; actual text;
begin
 if auth.uid() is not null or auth.jwt()->>'client_id' is not null or private.people_org() is null
    or key is null or key!~'^[a-f0-9]{64}$' or p_source not in ('hrm','diversify') then raise insufficient_privilege;end if;
 select * into c from private.people_connectors where source=p_source and digest=sha256(convert_to(key,'UTF8')) for update;
 if not found then raise insufficient_privilege;end if;
 if p_observed is null or p_observed not between now()-interval '2 minutes' and now()+interval '30 seconds'
   or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>524288 then raise exception 'Invalid sync';end if;
 if p_data='{}' then
   select jsonb_build_object('ids',coalesce(jsonb_agg(remote) filter(where kind='account'),'[]'),
    'tasks',coalesce(jsonb_agg(remote) filter(where kind='task'),'[]')) into result
    from private.people_links where source=p_source and remote is not null;
   return result;
 end if;
 if p_data?'code' then
  if p_data->>'id' is null or p_data->>'id'!~'^[a-zA-Z0-9_-]{1,80}$' or
     (p_source='hrm' and p_data->>'id'!~'^[1-9][0-9]{0,9}$') then raise exception 'Invalid ID';end if;
  select * into l from private.people_links where source=p_source and kind=p_data->>'kind' and remote is null
   and pending=sha256(convert_to(p_data->>'code','UTF8')) and expires>now() for update;
  if not found or not exists(select from public.organization_memberships m where m.user_id=l.actor and
    m.organization_id=private.people_org() and m.role='system_owner' and m.status='active' and m.member_kind='team')
    or (l.kind='account' and not exists(select from private.people_roster() where uid=l.target))
    or (l.kind='task' and not exists(select from private.people_work() where id=l.target and not closed))
    then raise insufficient_privilege;end if;
  update private.people_links set pending=null,expires=null,remote=p_data->>'id',started=now()
   where source=l.source and kind=l.kind and target=l.target;
  insert into private.people_history(actor,source,kind,target,action) values(l.actor,l.source,l.kind,l.target,'paired');
  return jsonb_build_object('ok',true);
 end if;
 if (p_data-array['people','tasks'])<>'{}' or jsonb_typeof(p_data->'people') is distinct from 'array'
    or jsonb_typeof(p_data->'tasks') is distinct from 'array' or (p_source='hrm' and p_data->'tasks'<>'[]')
    or p_observed<=c.observed then raise exception 'Invalid or stale sync';end if;
 for kind_key in select unnest(array['account','task']) loop
  for rec in select value from jsonb_array_elements(p_data->(case when kind_key='account' then 'people' else 'tasks' end)) loop
   if jsonb_typeof(rec) is distinct from 'object' or rec->>'id' is null or rec->>'status' is null or length(rec->>'status')>60
    or (p_source='diversify' and rec-array['id','project','status']<>'{}')
    or (kind_key='task' and (rec->>'project' is null or rec->>'project'!~'^[a-zA-Z0-9_-]{1,80}$')) then raise exception 'Invalid record';end if;
   if p_source='hrm' then
    if rec-array['id','status','employment','away','joining','leaving','start','end','manager']<>'{}'
     or rec->>'status' not in ('active','inactive','suspended')
     or coalesce(rec->>'employment','') not in ('active','outside','unknown')
     or (rec->>'manager' is not null and not exists(select from private.people_links where source='hrm' and remote=rec->>'manager'))
     or coalesce(rec->>'start','2000-01-01')!~'^\d{4}-\d\d-\d\d$' or coalesce(rec->>'end','2000-01-01')!~'^\d{4}-\d\d-\d\d$'
     or coalesce(rec->>'joining','open') not in ('open','completed')
     or coalesce(rec->>'leaving','open') not in ('open','completed')
     or jsonb_typeof(rec->'away') is distinct from 'array'
     or exists(select from jsonb_array_elements(rec->'away') x where jsonb_array_length(x)<>3
        or coalesce(x->>0,'')!~'^\d{4}-\d\d-\d\d$' or coalesce(x->>1,'')!~'^\d{4}-\d\d-\d\d$'
        or (x->>0)::date>(x->>1)::date or coalesce(x->>2,'') not in ('full','partial')) then raise exception 'Invalid coverage';end if;
   end if;
   update private.people_links set state=rec-'id', observed=p_observed
     where source=p_source and kind=kind_key and remote=rec->>'id' and (observed is null or observed<p_observed);
   if not found then raise exception 'Link changed';end if;
  end loop;
 end loop;
 -- A missing account or deleted task must never retain a green status.
 update private.people_links set state=null,observed=null where source=p_source and remote is not null
   and observed<p_observed;
 update private.people_connectors set received=now(),observed=p_observed where source=p_source;
 if p_source='hrm' then
  select jsonb_agg(jsonb_build_object('id',a.remote)||private.people_counts(a.target)) into result
   from private.people_links a join private.people_roster() u on u.uid=a.target
   where a.kind='account' and a.source='hrm' and a.state->>'status'='active'
   and (u.sphere in ('system_owner','operations_admin','contributor','department_manager','executive','project_owner') or u.sales in ('manager','rep'));
 else
  select jsonb_agg(jsonb_build_object('id',a.remote,'project',a.state->>'project','work',w.id,'status',w.stage)) into result
   from private.people_links a join private.people_work() w on a.kind='task' and a.target=w.id
   where a.source='diversify' and a.state is not null;
 end if;
 return jsonb_build_object('rows',coalesce(result,'[]'::jsonb));
end $$;

create function public.anka_people(p_org uuid,op text default 'read',src text default null,k text default null,
 subject uuid default null,expected timestamptz default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); ticket text; oldlink private.people_links; answer jsonb;
begin
 if p_org is null or p_org is distinct from private.people_org() or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or not exists(select from public.organization_memberships m join auth.users u on u.id=m.user_id
   where m.user_id=actor_id and m.organization_id=p_org and m.role='system_owner' and m.status='active' and m.member_kind='team'
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and u.raw_app_meta_data->>'workspace_scope' is null)
  then raise insufficient_privilege; end if;
 if op='read' then
  select jsonb_build_object('at',now(),
   'connectors',coalesce((select jsonb_object_agg(source,received) from private.people_connectors),'{}'),
   'people',coalesce((select jsonb_agg(to_jsonb(r)||private.people_counts(r.uid)||jsonb_build_object('contacts',(select count(*) from public.sales_records x where x.organization_id=p_org and x.owner_id=r.uid and x.kind='contact' and not x.archived),'sphereRole',r.sphere,'salesRole',r.sales,'availability',private.people_availability(r.uid)) order by r.person) from private.people_roster() r),'[]'),
   'work',coalesce((select jsonb_agg(to_jsonb(w)||jsonb_build_object('name',p.name) order by p.name,w.label) from private.people_work() w join public.projects p on p.id=w.project where not w.closed or exists(select from private.people_links a where a.kind='task' and a.target=w.id)),'[]'),
   'links',coalesce((select jsonb_agg(to_jsonb(a)-'pending'-'actor') from private.people_links a),'[]'),
   'events',coalesce((select jsonb_agg(to_jsonb(e)) from (select * from private.people_history order by id desc limit 50)e),'[]')) into answer;
  return answer;
 end if;
 if op is null or op not in ('issue','unlink') or src is null or src not in ('hrm','diversify') or k is null
  or k not in ('account','task') or (k='task' and src<>'diversify') or subject is null then raise exception 'Invalid action';end if;
 perform from private.people_connectors where source=src for update;
 if not found then raise exception 'Connector not configured';end if;
 select * into oldlink from private.people_links where source=src and kind=k and target=subject for update;
 if expected is distinct from oldlink.started then raise exception 'Refresh and review the current link';end if;
 if op='unlink' then
  if oldlink.started is null then raise exception 'No current link';end if;
  delete from private.people_links where source=src and kind=k and target=subject;
 else
  if oldlink.remote is not null or (k='account' and not exists(select from private.people_roster() where uid=subject))
   or (k='task' and not exists(select from private.people_work() where id=subject and not closed)) then raise exception 'Not eligible';end if;
  ticket:=gen_random_uuid()::text;
  insert into private.people_links(source,kind,target,pending,expires,actor) values
   (src,k,subject,sha256(convert_to(ticket,'UTF8')),now()+interval '10 minutes',actor_id)
   on conflict(source,kind,target) do update set pending=excluded.pending,expires=excluded.expires,actor=actor_id,started=now();
 end if;
 insert into private.people_history(actor,source,kind,target,action) values(actor_id,src,k,subject,op);
 return jsonb_build_object('code',ticket);
end $$;
revoke all on function private.people_org(),private.people_roster(),private.people_work(),private.people_counts(uuid),private.people_availability(uuid,date),private.people_cover(),
 public.anka_people_exchange(text,timestamptz,jsonb),public.anka_people(uuid,text,text,text,uuid,timestamptz) from public,anon,authenticated,anka_design_only,anka_sales_only;
grant execute on function public.anka_people_exchange(text,timestamptz,jsonb) to anon;
grant execute on function public.anka_people(uuid,text,text,text,uuid,timestamptz) to authenticated;

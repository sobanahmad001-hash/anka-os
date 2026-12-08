-- Run only against a fresh disposable PostgreSQL database using psql -X -v ON_ERROR_STOP=1.
begin;
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create table public.organizations(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated;
create or replace function public.is_team_organization_member(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = target_organization_id
      and membership.user_id = auth.uid()
      and membership.member_kind = 'team'
      and membership.status = 'active'
  );
$$;

create or replace function public.has_organization_role(
  target_organization_id uuid,
  allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = target_organization_id
      and membership.user_id = auth.uid()
      and membership.status = 'active'
      and membership.role = any(allowed_roles)
  );
$$;


\ir ../../supabase/migrations/20261208210000_sales_records.sql
\ir ../../supabase/migrations/20261208210100_sales_activity_tasks.sql
\ir ../../supabase/migrations/20261208210200_sales_relations.sql
\ir ../../supabase/migrations/20261208210300_sales_pipelines.sql
\ir ../../supabase/migrations/20261208210400_sales_task_lifecycle.sql
\ir ../../supabase/migrations/20261208210500_sales_customization.sql
\ir ../../supabase/migrations/20261208210600_sales_csv.sql
insert into public.organizations values ('10000000-0000-4000-8000-000000000001');
insert into auth.users select ('20000000-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,4) n;
insert into public.organization_memberships select o.id,u.id,'team','active',case when right(u.id::text,1)='4' then 'system_owner' else 'contributor' end from public.organizations o cross join auth.users u;
insert into public.sales_access select o.id,u.id,case when right(u.id::text,1)='3' then 'reader' else 'rep' end from public.organizations o cross join auth.users u;
set local role authenticated;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
insert into public.sales_records(organization_id,kind,name,visibility) values
 ('10000000-0000-4000-8000-000000000001','deal','Test deal','private'),
 ('10000000-0000-4000-8000-000000000001','company','Test company','team');
insert into public.sales_relations select d.id,c.id,'company' from public.sales_records d cross join public.sales_records c where d.kind='deal' and c.kind='company';
select public.sales_log_entry('30000000-0000-4000-8000-000000000001',id,'Call','2026-12-08 12:00Z','Fixture call','{}','Follow up','2026-12-09 12:00Z') from public.sales_records where kind='deal';
select public.sales_log_entry('30000000-0000-4000-8000-000000000001',id,'Call','2026-12-08 12:00Z','Fixture call','{}','Follow up','2026-12-09 12:00Z') from public.sales_records where kind='deal';
do $$begin if (select count(*) from public.sales_tasks)<>1 or (select count(*) from public.sales_activities)<>1 then raise exception 'retry duplicated entries';end if;end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
do $$begin
 if (select count(*) from public.sales_records)<>1 or exists(select from public.sales_relations) or exists(select from public.sales_tasks) or exists(select from public.sales_activities) then raise exception 'private record disclosure';end if;
 update public.sales_records set name='unauthorized';if found then raise exception 'rep modified another owner';end if;
end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000003';
do $$begin
 begin insert into public.sales_records(organization_id,kind,name) values('10000000-0000-4000-8000-000000000001','contact','forbidden');raise exception 'reader created contact';exception when insufficient_privilege then null;end;
end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';
do $$begin
 if (select count(*) from public.sales_records)<>2 then raise exception 'admin cannot see team';end if;
 update public.sales_records set owner_id='20000000-0000-4000-8000-000000000002' where kind='deal';
 if not found then raise exception 'admin assignment failed';end if;
end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
do $$begin if (select count(*) from public.sales_relations)<>1 or (select count(*) from public.sales_record_history where changes?'owner_id')<>1 then raise exception 'assignment or history missing';end if;end$$;
update public.sales_records set stage_id=(select id from public.sales_stages where outcome='won') where kind='deal';
do $begin
 if (select count(*) from public.sales_records r join public.sales_stages s on s.id=r.stage_id where s.outcome='won')<>1 then raise exception 'won deal missing';end if;
 if (select count(*) from public.sales_record_history where changes?'stage_id')<>1 then raise exception 'stage history missing';end if;
 begin update public.sales_stages set name='Rep stage';if found then raise exception 'rep edited pipeline';end if;exception when insufficient_privilege then null;end;
end$;
insert into public.sales_tasks(record_id,title,assignee_id,due_at) select id,'Fixture task',auth.uid(),now()-interval '1 hour' from public.sales_records where kind='deal';
do $begin if (select count(*) from public.sales_tasks where title='Fixture task' and due_at<now() and completed_at is null)<>1 then raise exception 'overdue task missing';end if;end$;
update public.sales_tasks set due_at=now()+interval '1 day',priority='High' where title='Fixture task';
update public.sales_tasks set completed_at=now() where title='Fixture task';
do $begin if (select count(*) from public.sales_tasks where title='Fixture task' and due_at>now() and completed_at is not null and priority='High')<>1 then raise exception 'task lifecycle failed';end if;end$;
do $declare org uuid='10000000-0000-4000-8000-000000000001';company uuid;result jsonb;
begin
 select id into strict company from public.sales_records where kind='company';
 result=public.sales_import_row(org,'contact',repeat('a',64),1,'Fixture contact','{"title":"Buyer"}',company,null,false);
 if result->>'status'<>'imported' then raise exception 'import rejected';end if;
 result=public.sales_import_row(org,'contact',repeat('a',64),1,'Fixture contact','{"title":"Buyer"}',company,null,false);
 if result->>'status'<>'already imported' then raise exception 'retry duplicated contact';end if;
 result=public.sales_import_row(org,'contact',repeat('b',64),2,'Fixture contact','{}',null,null,false);
 if result->>'status'<>'possible duplicate' then raise exception 'duplicate warning missing';end if;
 if (select count(*) from public.sales_relations where related_id=company)<>2 then raise exception 'import lost association';end if;
end$;
rollback;

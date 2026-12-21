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
-- Minimal Workshop contracts for this isolated CRM transaction test.
create table public.profiles(id uuid primary key,full_name text);
create table public.clients(id uuid primary key default gen_random_uuid(),organization_id uuid,name text);
create table public.agency_clients(id uuid primary key default gen_random_uuid(),organization_id uuid,canonical_client_id uuid);
create table public.brands(id uuid primary key default gen_random_uuid(),client_id uuid,organization_id uuid,status text,is_default boolean);
create table public.projects(id uuid primary key default gen_random_uuid(),client_id uuid,organization_id uuid,name text);
grant select on public.clients,public.projects,public.agency_clients,public.brands to authenticated;
create function public.create_commercial_client(org uuid,n text,b text) returns jsonb language plpgsql security definer as $$
declare c uuid;a uuid;brand uuid;
begin insert into public.clients(organization_id,name) values(org,n) returning id into c;
insert into public.agency_clients(organization_id,canonical_client_id) values(org,c) returning id into a;
insert into public.brands(client_id,organization_id,status,is_default) values(a,org,'active',true) returning id into brand;
return jsonb_build_object('canonical_client',jsonb_build_object('id',c),'brand',jsonb_build_object('id',brand));end $$;
create function public.create_draft_project(org uuid,request uuid,n text,brief text,t text,c uuid,b uuid,m uuid,s date,d date,scope text,exclusions text) returns jsonb language plpgsql security definer as $$
declare project uuid;
begin insert into public.projects(client_id,organization_id,name) values(c,org,n) returning id into project;
return jsonb_build_object('project_id',project);end $$;
\ir ../../supabase/migrations/20261208210700_sales_workshop_handoff.sql
\ir ../../supabase/migrations/20261208210800_sales_team.sql
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
create table storage.objects(bucket_id text,name text);
alter table storage.objects enable row level security;
\ir ../../supabase/migrations/20261208210900_sales_activity_links.sql
\ir ../../supabase/migrations/20261208211000_sales_documents.sql
\ir ../../supabase/migrations/20261208211100_sales_bulk_update.sql
\ir ../../supabase/migrations/20261208211200_sales_duplicate_review.sql
\ir ../../supabase/migrations/20261208211300_sales_choices.sql
\ir ../../supabase/migrations/20261208211400_sales_related_tasks.sql
create table public.notifications(organization_id uuid,user_id uuid,type text,title text,body text,entity_type text,entity_id uuid,action_url text,archived_at timestamptz);
grant select on public.notifications to authenticated;
\ir ../../supabase/migrations/20261208211500_sales_task_reminders.sql
\ir ../../supabase/migrations/20261208211600_sales_workshop_references.sql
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
do $$begin
 if (select count(*) from public.sales_records r join public.sales_stages s on s.id=r.stage_id where s.outcome='won')<>1 then raise exception 'won deal missing';end if;
 if (select count(*) from public.sales_record_history where changes?'stage_id')<>1 then raise exception 'stage history missing';end if;
 begin update public.sales_stages set name='Rep stage';if found then raise exception 'rep edited pipeline';end if;exception when insufficient_privilege then null;end;
end$$;
insert into public.sales_tasks(record_id,title,assignee_id,due_at) select id,'Fixture task',auth.uid(),now()-interval '1 hour' from public.sales_records where kind='deal';
do $$begin if (select count(*) from public.sales_tasks where title='Fixture task' and due_at<now() and completed_at is null)<>1 then raise exception 'overdue task missing';end if;end$$;
update public.sales_tasks set due_at=now()+interval '1 day',priority='High' where title='Fixture task';
update public.sales_tasks set completed_at=now() where title='Fixture task';
do $$begin if (select count(*) from public.sales_tasks where title='Fixture task' and due_at>now() and completed_at is not null and priority='High')<>1 then raise exception 'task lifecycle failed';end if;end$$;
do $$declare org uuid='10000000-0000-4000-8000-000000000001';company uuid;result jsonb;
begin
 select id into strict company from public.sales_records where kind='company';
 result=public.sales_import_row(org,'contact',repeat('a',64),1,'Fixture contact','{"title":"Buyer"}',company,null,false);
 if result->>'status'<>'imported' then raise exception 'import rejected';end if;
 result=public.sales_import_row(org,'contact',repeat('a',64),1,'Fixture contact','{"title":"Buyer"}',company,null,false);
 if result->>'status'<>'already imported' then raise exception 'retry duplicated contact';end if;
 result=public.sales_import_row(org,'contact',repeat('b',64),2,'Fixture contact','{}',null,null,false);
 if result->>'status'<>'possible duplicate' then raise exception 'duplicate warning missing';end if;
 if (select count(*) from public.sales_relations where related_id=company)<>2 then raise exception 'import lost association';end if;
end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';
do $$declare deal uuid;receipt public.sales_handoffs;second public.sales_handoffs;
begin
 select id into strict deal from public.sales_records where kind='deal';
 receipt=public.sales_handoff(deal,null,null,'Fixture delivery client','Fixture project','Selected context');
 second=public.sales_handoff(deal,null,null,'Fixture delivery client','Fixture project','Selected context');
 if receipt.project_id<>second.project_id or (select count(*) from public.projects)<>1 or (select count(*) from public.clients)<>1 or receipt.brief<>'Selected context' then raise exception 'handoff duplicated or lost information';end if;
end$$;
do $$declare org uuid='10000000-0000-4000-8000-000000000001';deal uuid;company uuid;entry uuid;field uuid;
begin
 select id into strict deal from public.sales_records where kind='deal';
 select id into strict company from public.sales_records where kind='company';
 entry=public.sales_log_linked_entry(gen_random_uuid(),deal,'Meeting',now(),'Fixture meeting','{}',null,null,array[company]);
 if (select count(*) from public.sales_record_timeline(company) where id=entry)<>1 or (select count(*) from public.sales_record_timeline(deal) where id=entry)<>1 then raise exception 'shared timeline missing';end if;
 perform public.sales_bulk_update(org,array[deal,company],null,'Fixture tag');
 if (select count(*) from public.sales_records where details->>'tags'='Fixture tag')<>2 then raise exception 'bulk tag mismatch';end if;
 insert into public.sales_fields(organization_id,kind,label,field_type) values(org,'deal','Fixture field','text') returning id into field;
 update public.sales_records set details=jsonb_set(details,array[field::text],'"kept"') where id=deal;
 update public.sales_fields set retired=true where id=field;
 if not exists(select from public.sales_records where id=deal and details->>field::text='kept') then raise exception 'retirement erased value';end if;
 insert into public.sales_views(organization_id,kind,name,settings) values(org,'deal','Fixture view','{"mine":true}');
 insert into public.sales_document_links(record_id,title,url) values(deal,'Fixture proposal','https://example.invalid/proposal');
end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
do $$begin if exists(select from public.sales_views) then raise exception 'saved view disclosed';end if;end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';
do $$declare org uuid='10000000-0000-4000-8000-000000000001';kept uuid;src uuid;entry uuid;
begin
 insert into public.sales_records(organization_id,kind,name) values(org,'company','Kept fixture') returning id into kept;
 insert into public.sales_records(organization_id,kind,name,details) values(org,'company','Duplicate fixture','{"notes":"Keep this note"}') returning id into src;
 entry=public.sales_log_entry(gen_random_uuid(),src,'Call',now(),'Original call','{}',null,null);
 perform public.sales_merge_duplicates(kept,src);
 perform public.sales_merge_duplicates(kept,src);
 if not exists(select from public.sales_record_timeline(kept) where id=entry) or not exists(select from public.sales_records where id=src and archived and details->>'notes'='Keep this note') then raise exception 'merge lost history';end if;
 insert into public.sales_choices(organization_id,category,value) values(org,'industry','Fixture industry');
end$$;
do $$declare task uuid;company uuid;linked integer;
begin
 select t.id into strict task from public.sales_tasks t where title='Fixture task';
 select id into strict company from public.sales_records where name='Test company';
 perform public.sales_set_task_links(task,array[company]);
 select count(*) into linked from public.sales_record_tasks(company) where id=task;
 if linked<>1 then raise exception 'linked task missing';end if;
 perform public.sales_set_task_links(task,array[company]);
 if (select count(*) from public.sales_task_links where task_id=task)<>1 then raise exception 'task link duplicated';end if;
end$$;
do $$begin
 if exists(select from public.notifications n join public.sales_tasks t on t.id=n.entity_id where t.completed_at is not null and n.archived_at is null) then raise exception 'completed task has active reminder';end if;
 if not exists(select from public.notifications where entity_type='sales_task' and archived_at is not null) then raise exception 'rescheduling did not replace reminders';end if;
end$$;
insert into public.sales_workshop_references(record_id,project_id) select r.id,p.id from public.sales_records r cross join public.projects p where r.name='Test company';
do $$begin if (select count(*) from public.sales_workshop_references)<>1 or (select count(*) from public.projects)<>1 then raise exception 'existing project link failed';end if;end$$;
reset role;
create role service_role;
create table public.integration_connections(id uuid primary key);
\ir ../../supabase/migrations/20261209153000_sales_research.sql
\ir ../../supabase/migrations/20261209153100_sales_research_provider.sql
set local role authenticated;
do $$declare company uuid;brief uuid=gen_random_uuid(); logged uuid=gen_random_uuid(); draft uuid=gen_random_uuid(); answer jsonb;
begin
 select id into strict company from public.sales_records where name='Test company';
 perform public.sales_research_save(brief,company,'brief','{"playbook":"hvac","match":"confirmed","evidence":[{"role":"strength","text":"Warranty intake","date":"2025-01-01","url":"https://example.invalid/warranty"}]}');
 answer=jsonb_build_object('at',now(),'outcome','Appointment','speaker','Fixture rep','answer','Dispatch handles requests','next','Review intake','due',now()+interval '1 day');
 perform public.sales_research_save(logged,company,'call',answer);
 perform public.sales_research_save(logged,company,'call',answer);
 perform public.sales_research_save(gen_random_uuid(),company,'handoff',jsonb_build_object('brief_id',brief,'call_id',logged,'appointment','Tuesday'));
 perform public.sales_research_save(draft,company,'audit',jsonb_build_object('brief_id',brief,'call_id',logged,'draft','Review dispatch with the owner'));
 if (select payload->'saved_call'->>'answer' from public.sales_research_entries where id=draft) is distinct from 'Dispatch handles requests' then raise exception 'Lost answer';end if;
end$$;
\ir contact-first-fixture.sql
\ir recording-fixture.sql
rollback;

-- Run the independent business permissions contract in a fresh transaction.
\ir business-access-fixture.sql

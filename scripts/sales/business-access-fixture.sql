-- Disposable PostgreSQL only. Synthetic organization, users and People status.
begin;
create role anon;
create role authenticated;
create role anka_sales_only;
create schema auth;
create schema private;
create schema sales_private;
create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{"role":"authenticated"}'::jsonb $$;
create table auth.users(id uuid primary key,email text,last_sign_in_at timestamptz default now(),banned_until timestamptz,deleted_at timestamptz);
create table public.organizations(id uuid primary key,status text default 'active');
create table public.profiles(id uuid primary key,full_name text);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
create table public.sales_access(organization_id uuid,user_id uuid,access_level text);
create table sales_private.invitations(organization_id uuid,user_id uuid,access_level text);
create table public.sales_pipelines(id uuid primary key,organization_id uuid,name text);
create table public.sales_stages(id uuid primary key,pipeline_id uuid,outcome text,position int,retired bool default false);
create table public.sales_records(id uuid primary key default gen_random_uuid(),organization_id uuid,kind text,owner_id uuid,name text,stage_id uuid,archived boolean default false,details jsonb default '{}');
alter table public.sales_records enable row level security;
create policy base on public.sales_records for all to authenticated,anka_sales_only using(true) with check(true);
grant select,insert,update on public.sales_records to authenticated,anka_sales_only;
create table public.sales_relations(record_id uuid,related_id uuid,relation text);
create table public.sales_tasks(id uuid primary key default gen_random_uuid(),record_id uuid,assignee_id uuid,activity_id uuid,title text,due_at timestamptz,work_type text,completed_at timestamptz);
create table public.sales_activities(id uuid primary key default gen_random_uuid(),record_id uuid,author_id uuid,kind text,occurred_at timestamptz,summary text,details jsonb);
create table sales_private.sales_commands(actor uuid,request uuid,contact uuid,payload jsonb,primary key(actor,request));
create table sales_private.sales_meetings(id uuid primary key,org uuid,contact uuid,booked_by uuid,closer uuid,starts timestamptz,ends timestamptz,zone text,link text,invite text,problem text,answer text,next_step text,state text default 'pending',revision int default 1,deal uuid,accepted_at timestamptz,result text);
create function private.people_org() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
create function private.people_availability(who uuid) returns text language sql stable as $$ select case when who='00000000-0000-0000-0000-000000000004' then current_setting('test.availability') else 'unlinked' end $$;
create function sales_private.sales_category(text) returns text language sql as $$ select 'task' $$;
create function sales_private.sales_stopped(uuid,uuid,jsonb,text) returns bool language sql as $$ select false $$;
create function sales_private.sales_declined(uuid) returns bool language sql as $$ select false $$;
CREATE OR REPLACE FUNCTION sales_private.callhippo_role(org uuid, actor uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare invited text; membership_role text; access text;
begin
 if actor is null or not exists(select from auth.users u where u.id=actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then return null;end if;
 select i.access_level into invited from sales_private.invitations i where i.organization_id=org and i.user_id=actor;
 if found then return case when invited in ('rep','manager') then invited end;end if;
 select m.role,a.access_level into membership_role,access from public.organization_memberships m
 left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=org and m.user_id=actor and m.member_kind='team' and m.status='active';
 return case when membership_role in ('system_owner','operations_admin') then 'admin' when access in ('manager','rep') then access end;
end $function$
;
create function public.has_organization_role(uuid,text[]) returns boolean language sql security definer as $$
 select exists(select from public.organization_memberships where organization_id=$1 and user_id=auth.uid() and status='active' and role=any($2))
$$;
create function public.sales_role(uuid) returns text language sql security definer as $$ select sales_private.callhippo_role($1,auth.uid()) $$;
\ir ../../supabase/migrations/20261221200000_sales_business_access.sql
\ir ../../supabase/migrations/20261221200100_sales_business_actions.sql

do $test$
declare
 o uuid=private.people_org(); own uuid='00000000-0000-0000-0000-000000000002';
 mgr uuid='00000000-0000-0000-0000-000000000003'; rep uuid='00000000-0000-0000-0000-000000000004';
 a uuid=gen_random_uuid(); b uuid=gen_random_uuid(); r uuid=gen_random_uuid(); m uuid=gen_random_uuid();
 req uuid; deal_id uuid; body jsonb; rev int; off_state text;
 rights text[]=array['discovery','proposal','pricing','negotiation','close','handoff'];
begin
 insert into public.organizations(id) values(o);
 insert into auth.users(id,email) values(own,'owner@example.test'),(mgr,'manager@example.test'),(rep,'agent@example.test');
 insert into public.organization_memberships values(o,own,'team','active','system_owner'),(o,mgr,'team','active','member');
 insert into public.sales_access values(o,mgr,'manager');
 insert into sales_private.invitations values(o,rep,'rep');
 insert into public.sales_pipelines values(a,o,'A'),(b,o,'B');
 insert into public.sales_stages(id,pipeline_id,outcome,position) values(gen_random_uuid(),a,'open',1),(gen_random_uuid(),a,'won',2),(gen_random_uuid(),b,'open',1);
 insert into public.sales_records(id,organization_id,kind,owner_id,name) values(r,o,'contact',rep,'Test');
 perform set_config('test.availability','available',true);
 perform set_config('test.actor',own::text,true);
 assert jsonb_array_length(public.sales_business_team(o)->'pipelines')=2;
 perform public.sales_save_business_access(o,a,mgr,array['manage'],0);
 perform set_config('test.actor',mgr::text,true);
 assert jsonb_array_length(public.sales_business_team(o)->'pipelines')=1;
 begin
  perform public.sales_save_business_access(o,b,rep,rights,0);
  raise exception 'Cross-business grant accepted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.sales_save_business_access(o,a,mgr,array['manage'],1);
  raise exception 'Self grant accepted';
 exception when insufficient_privilege then null;end;
 perform public.sales_save_business_access(o,a,rep,rights,0);
 begin
  perform public.sales_save_business_access(o,a,rep,'{}',0);
  raise exception 'Stale update accepted';
 exception when raise_exception then if sqlerrm not like 'Permissions changed%' then raise; end if; end;
 perform set_config('test.actor',rep::text,true);
 assert sales_private.business_rights(o,b,rep)='{}';
 foreach off_state in array array['inactive','away','stale','check dates'] loop
  perform set_config('test.availability',off_state,true);
  assert sales_private.business_rights(o,a,rep)='{}';
 end loop;
 perform set_config('test.availability','available',true);
 body=jsonb_build_object('op','book','owner',rep,'pipeline',b,'due',now()+interval '1 day','end',now()+interval '25 hours',
   'zone','UTC','invite','pending','problem','test','answer','example','step','discovery');
 begin
  perform public.sales_work_action(r,m,body);
  raise exception 'Cross-business self booking accepted';
 exception when raise_exception then if sqlerrm not like 'Check closer%' then raise; end if;end;
 perform public.sales_work_action(r,gen_random_uuid(),body||jsonb_build_object('owner',mgr));
 perform public.sales_work_action(r,m,body||jsonb_build_object('pipeline',a));
 select revision into rev from sales_private.sales_meetings where id=m;
 perform public.sales_work_action(r,gen_random_uuid(),jsonb_build_object('op','accept','meeting',m,'revision',rev));
 perform public.sales_work_action(r,gen_random_uuid(),jsonb_build_object('op','held','meeting',m,'revision',rev+1,'note','test'));
 perform public.sales_work_action(r,gen_random_uuid(),jsonb_build_object('op','qualify','meeting',m,'revision',rev+2,'note','scope','due',now()+interval '1 day','amount','100','currency','USD'));
 select deal into deal_id from sales_private.sales_meetings where id=m;
 assert exists(select from public.sales_records d join public.sales_stages s on d.stage_id=s.id where d.id=deal_id and s.pipeline_id=a);
 body=jsonb_build_object('op','decision','decision','won','meeting',m,'revision',rev+3,'note','test');
 perform set_config('test.actor',mgr::text,true);
 perform public.sales_save_business_access(o,a,rep,array['discovery','pricing'],1);
 perform set_config('test.actor',rep::text,true);
 begin
  perform public.sales_work_action(r,gen_random_uuid(),body||jsonb_build_object('pipeline',b));
  raise exception 'Revoked close permission ignored';
 exception when insufficient_privilege then null;end;
 perform set_config('test.actor',mgr::text,true);
 perform public.sales_save_business_access(o,a,rep,rights,2);
 perform set_config('test.actor',rep::text,true);
 update public.sales_records set owner_id=mgr where id=r;
 begin
  perform public.sales_work_action(r,gen_random_uuid(),body);
  raise exception 'Former owner accepted';
 exception when raise_exception then if sqlerrm not like 'Assigned contact%' then raise;end if;end;
 update public.sales_records set owner_id=rep where id=r;
 req=gen_random_uuid();
 perform public.sales_work_action(r,req,body);
 perform public.sales_work_action(r,req,body);
 assert exists(select from public.sales_records d join public.sales_stages s on d.stage_id=s.id where d.id=deal_id and s.outcome='won');
 perform public.sales_work_action(r,gen_random_uuid(),jsonb_build_object('op','request_handoff','meeting',m,'revision',rev+4,'note','approved scope'));
 assert (select handoff_requested_at is not null from sales_private.sales_meetings where id=m);
 update sales_private.invitations set access_level='paused' where user_id=rep;
 update sales_private.invitations set access_level='rep' where user_id=rep;
 assert sales_private.business_rights(o,a,rep)='{}';
 update public.organization_memberships set status='inactive' where user_id=mgr;
 assert sales_private.business_rights(o,a,mgr)='{}';
 assert (select count(*) from sales_private.business_history)>=6;
end $test$;
set local role authenticated;
do $$
begin
 begin
  perform public.sales_import_row('00000000-0000-0000-0000-000000000001','deal','test',1,'demo','{}',null,null,false);
  raise exception 'Deal import allowed';
 exception when insufficient_privilege then null;end;
 begin
  insert into public.sales_records(kind) values('deal');
  raise exception 'Direct deal creation allowed';
 exception when insufficient_privilege then null;end;
 update public.sales_records set details='{}' where kind='deal';
 assert not found;
 begin
  perform public.sales_business_team('00000000-0000-0000-0000-000000000001');
  raise exception 'Agent viewed grant panel';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
\ir customer-relationships.sql
\ir pipeline-desk.sql
\ir campaign-workspace.sql
\ir queue-lookup.sql
\ir inbound-access.sql
\ir inbox-reads.sql
rollback;

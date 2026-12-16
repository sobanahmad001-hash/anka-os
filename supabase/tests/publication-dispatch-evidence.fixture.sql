-- Standalone disposable database. Real permissions, immutable journal and transition checks.
\set ON_ERROR_STOP on
begin;
create schema private;
do $$declare r text;begin foreach r in array array['anon','authenticated','service_role'] loop
 if not exists(select 1 from pg_roles where rolname=r) then execute format('create role %I',r); end if;
end loop;end$$;
create table private.website_publication_targets(id uuid primary key,organization_id uuid,project_id uuid,engagement_id uuid);
create table private.website_publication_reviews(id uuid primary key,target_id uuid);
create table private.website_publication_commands(id uuid primary key,review_id uuid,created_by uuid,request_id uuid,created_at timestamptz);
create table private.website_publication_results(command_id uuid primary key);
create function private.website_native_immutable() returns trigger language plpgsql as $$begin raise exception 'Immutable';end$$;
\ir ../migrations/20261218091800_publication_dispatch_evidence.sql
create function pg_temp.uid(i int) returns uuid language sql immutable as $$ select ('aaaaaaaa-aaaa-4aaa-8aaa-'||lpad(i::text,12,'0'))::uuid $$;
insert into private.website_publication_targets values(pg_temp.uid(1),pg_temp.uid(2),pg_temp.uid(3),pg_temp.uid(4));
insert into private.website_publication_reviews values(pg_temp.uid(5),pg_temp.uid(1));
insert into private.website_publication_commands select pg_temp.uid(i),pg_temp.uid(5),pg_temp.uid(6),pg_temp.uid(i+10),
 case when i=9 then now() - interval '12 minutes' else now() end from generate_series(7,9) i;
create function pg_temp.phase(i int,p text,proof text default null,actor int default 6,project int default 3)
 returns text language sql as $$ select public.website_publication_phase(pg_temp.uid(2),pg_temp.uid(project),pg_temp.uid(4),pg_temp.uid(actor),pg_temp.uid(i+10),p,proof) $$;
create function pg_temp.denied(q text) returns void language plpgsql as $$begin
 begin execute q; exception when others then return; end;
 raise exception 'Expected denial for %',q;
end$$;
do $$begin
 assert pg_temp.phase(9,'read') is null;
 perform pg_temp.denied($q$select pg_temp.phase(7,'dispatch_boundary')$q$);
 assert pg_temp.phase(7,'preflight')='preflight';
 perform pg_temp.denied($q$select pg_temp.phase(7,'preflight')$q$);
 assert pg_temp.phase(7,'dispatch_boundary')='dispatch_boundary';
 perform pg_temp.denied($q$select pg_temp.phase(7,'dispatch_boundary')$q$);
 perform pg_temp.denied($q$select pg_temp.phase(7,'closed_before_admission',repeat('b',64))$q$);
 perform pg_temp.denied($q$select pg_temp.phase(9,'read',null,8)$q$);
 perform pg_temp.denied($q$select pg_temp.phase(9,'read',null,6,4)$q$);
 perform pg_temp.denied($q$select pg_temp.phase(9,'closed_before_admission')$q$);
 assert pg_temp.phase(9,'closed_before_admission',repeat('a',64))='closed_before_admission';
 assert pg_temp.phase(9,'closed_before_admission',repeat('a',64))='closed_before_admission';
 perform pg_temp.denied($q$select pg_temp.phase(9,'closed_before_admission',repeat('c',64))$q$);
 perform pg_temp.denied($q$select pg_temp.phase(9,'dispatch_boundary')$q$);
 insert into private.website_publication_results values(pg_temp.uid(8));
 perform pg_temp.denied($q$select pg_temp.phase(8,'preflight')$q$);
 perform pg_temp.denied($q$delete from private.website_publication_phases$q$);
 assert not has_function_privilege('authenticated','public.website_publication_phase(uuid,uuid,uuid,uuid,uuid,text,text)','execute');
 assert not has_table_privilege('service_role','private.website_publication_phases','insert');
end$$;
rollback;

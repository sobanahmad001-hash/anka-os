-- Minimal provider contracts for executing the real work board in this transaction.
alter table public.sales_records add column updated_at timestamptz default now();
alter table public.sales_stages add column name text default 'Discovery';
alter table sales_private.agent_mail add column parent_id uuid,add column occurred_at timestamptz;
create function sales_private.call_number(text) returns text language sql as $$select $1$$;
create function sales_private.prospect_blocked(jsonb) returns boolean language sql as $$select false$$;
create function sales_private.intel_key(jsonb) returns text language sql as $$select 'sample'$$;
create function sales_private.contact_agents(uuid) returns table(id uuid,label text) language sql as $$select user_id,'Agent' from sales_private.invitations where organization_id=$1 and access_level='rep'$$;
create table sales_private.prospects(id uuid,org_id uuid,person jsonb,state text,contact_id uuid,match_keys text[]);
create table sales_private.intel_batch(id uuid primary key,org uuid,max_micro int,max_half int,created timestamptz);
create table sales_private.intel(subject uuid,org uuid,budget uuid,state text,report jsonb,ai_state text,hunter_result text,finished timestamptz,fingerprint text,pool boolean,ai_run uuid,hunter_half int);
create table sales_private.preparation(contact uuid,state text,source text,finished timestamptz,report jsonb);
create table public.sales_research_runs(id uuid,actual bigint,reserved bigint);
create table public.sales_call_recordings(activity_id uuid,analysis jsonb);
create table public.notifications(id uuid,title text,body text,action_url text,created_at timestamptz,organization_id uuid,user_id uuid,archived_at timestamptz,read_at timestamptz,entity_type text);
create table public.sales_callhippo_receipts(organization_id uuid,call_sid text,activity_id uuid,outcome text,received_at timestamptz,pending_event jsonb,processing_version int);
create table sales_private.receipt_review(org uuid,sid text,evidence text,reviewed_at timestamptz);
create table sales_private.callhippo_attempts(organization_id uuid,call_sid text);
create table sales_private.callhippo_agents(organization_id uuid,user_id uuid);
create table public.sales_handoffs(deal_id uuid primary key,project_id uuid,brief jsonb);
alter table public.notifications add column project_id uuid,add column entity_id uuid,add column type text;
create table public.sales_document_links(id uuid,title text,url text,record_id uuid);
create table public.projects(id uuid,name text);
create table private.sphere_eligible_managers(project_id uuid,organization_id uuid,user_id uuid);
create table public.tasks(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,user_id uuid,created_by uuid,
 department_id text,assigned_to uuid,title text,status text,due_date date,description text,priority text);

-- Read the original delivery function from the checked-out migration, preserving
-- backslashes in SQL strings. The fixture runs with psql from the repository root.
create temporary table delivery_source(n serial,line text);
\copy delivery_source(line) from 'supabase/migrations/20261215192000_sales_operating_cycle.sql' with (format csv,delimiter E'\x01',quote E'\x02')
do $fixture$
declare source text;
begin
 select string_agg(line,E'\n' order by n) into source from delivery_source
 where n between (select n from delivery_source where line like 'create function public.sales_delivery(%')
 and (select n-1 from delivery_source where line like 'revoke all on function public.sales_delivery(%');
 if source is null then raise exception 'Missing delivery definition';end if;
 execute source;
end $fixture$;

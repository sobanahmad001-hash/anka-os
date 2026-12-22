create table sales_private.website_inquiries(request uuid,contact uuid,resolved_at timestamptz,resolved_by uuid);
alter table public.sales_records add column if not exists visibility text;
alter table public.sales_tasks add column if not exists priority text;
alter table sales_private.agent_mail add column if not exists peer text;
create table sales_private.incoming_calls(id uuid,org uuid,caller text,started timestamptz);
create or replace function public.sales_invited_role(uuid) returns text language sql as $$ select access_level from sales_private.invitations where organization_id=$1 and user_id=auth.uid() $$;
create or replace function auth.role() returns text language sql as $$select current_setting('test.role')$$;
-- Only inside the disposable business access transaction. Simulate the cron registration.
create schema cron;
create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;
\ir ../../supabase/migrations/20261223024300_inbound_desk.sql
\ir ../../supabase/migrations/20261223041000_sales_inbound_access.sql
do $tests$
declare o uuid=private.people_org(); own uuid='00000000-0000-0000-0000-000000000002'; rep uuid='00000000-0000-0000-0000-000000000004';
 k uuid=gen_random_uuid(); another uuid=gen_random_uuid(); c uuid=gen_random_uuid();
 q jsonb='{"name":"Example","email":"sample@example.test","notes":"New website","service":"Website","timeline":"May"}';
begin
 perform set_config('test.actor',own::text,true);perform set_config('test.role','authenticated',true);
 insert into public.sales_records(id,organization_id,kind,name,owner_id,details) values(c,o,'contact','Test',rep,q);
 perform sales_private.ib_add(o,k,'Website',q);perform sales_private.ib_add(o,k,'Website',q);
 assert (select count(*) from sales_private.inbound_cases where request=k)=1;
 assert (select payload->>'timeline' from sales_private.inbound_cases where request=k)='May';
 perform public.sales_inbound(o,jsonb_build_object('op','assign','agent',rep,'id',k,'version',1));
 assert (select count(*) from public.sales_tasks where record_id=c and completed_at is null)=1;
 assert (select owner_id from public.sales_records where id=c)=rep;
 perform sales_private.ib_add(o,another,'Website',q);
 assert (select count(*) from sales_private.inbound_cases where payload->>'email'='sample@example.test')=2;
 begin
  perform public.sales_inbound(o,jsonb_build_object('op','update','stage','Won','id',k,'version',2));
  raise exception 'Unqualified revenue';
 exception when raise_exception then if sqlerrm not like 'Qualify the inquiry%' then raise;end if;end;
 perform set_config('test.actor',rep::text,true);perform set_config('test.role','anka_sales_only',true);
 assert jsonb_array_length(public.sales_inbound(o)->'rows')=1;
 begin
  perform public.sales_inbound(o,jsonb_build_object('op','update','stage','Proposal','id',k,'version',2));
  raise exception 'Agent proposal should fail';
 exception when insufficient_privilege then null;end;
 update sales_private.invitations set access_level=null where organization_id=o and user_id=rep;
 begin
  perform public.sales_inbound(o);
  raise exception 'Revoked access';
 exception when insufficient_privilege then null;end;
end $tests$;

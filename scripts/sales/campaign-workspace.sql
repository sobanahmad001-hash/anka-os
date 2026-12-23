-- Executed only in the disposable business fixture
alter table public.sales_records add column created_at timestamptz default now();
create table public.sales_views(id uuid default gen_random_uuid(),organization_id uuid,user_id uuid,kind text,name text,settings jsonb);
\ir ../../supabase/migrations/20261223073000_sales_campaign_workspace.sql
do $test$
declare o uuid=private.people_org(); own uuid='00000000-0000-0000-0000-000000000002'; rep uuid='00000000-0000-0000-0000-000000000004';
 b uuid; c uuid; r jsonb; uploads jsonb='[{"name":"Bay","company":"Bay","email":"bay@example.test","campaign":"Jobs","role":"Marketing"},{"name":"Bay","company":"Bay","email":"bay@example.test","campaign":"Jobs","role":"Dispatch"}]';
begin
 select id into b from public.sales_pipelines where name='B';
 perform set_config('test.actor',own::text,true);
 r=public.sales_campaign_intake(o,b,uploads);
 assert r->>'added'='2',r::text;
 assert (select count(*)=1 from public.sales_records where name='Bay');
 select id into c from public.sales_records where name='Bay';
 assert (select owner_id is null from public.sales_records where id=c);
 assert public.sales_campaign_intake(o,b,uploads)->>'skipped'='2';
 assert public.sales_campaign_intake(o,b,'[{"name":"Bay","company":"Bay","email":"new@example.test","campaign":"Jobs"}]')->>'skipped'='1';
 assert jsonb_array_length(public.sales_focus_board(o)->'signals')=2;
 perform public.sales_focus_view(o,'Private','{"q":"Hiring"}');
 assert jsonb_array_length(public.sales_focus_board(o)->'focusViews')=1;
 perform set_config('test.actor',rep::text,true);
 assert jsonb_array_length(public.sales_focus_board(o)->'signals')=0;
 assert jsonb_array_length(public.sales_focus_board(o)->'focusViews')=0;
 assert public.sales_campaign_intake(o,b,uploads)->>'added'='0';
 begin
  perform public.sales_campaign_intake(o,b,jsonb_build_array(jsonb_build_object('target',c,'campaign','Attempt')));
  raise exception 'Agent changed campaign by ID';
 exception when insufficient_privilege then null;end;
 update public.sales_records set owner_id=rep where id=c;
 assert jsonb_array_length(public.sales_focus_board(o)->'signals')=2;
 begin
  perform public.sales_campaign_intake(o,gen_random_uuid(),uploads);raise exception 'Wrong business';
 exception when insufficient_privilege then null;end;
end $test$;

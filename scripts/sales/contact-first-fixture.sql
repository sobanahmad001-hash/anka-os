-- Included inside the disposable CRM transaction.
reset role;
\ir ../../supabase/migrations/20261210180500_sales_b2b_intake.sql
set local role authenticated;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';
do $$
declare org uuid='10000000-0000-4000-8000-000000000001'; a jsonb; b jsonb; c uuid; p uuid; brief uuid=gen_random_uuid(); req uuid=gen_random_uuid(); payload jsonb;
begin
  a=public.sales_b2b_import(org,'Fixture Person','Fixture HVAC','HVAC','https://fixture.invalid','person@example.invalid','+12025550174',true);
  if exists(select from public.sales_records where name='Fixture HVAC') then raise exception 'Preview wrote records'; end if;
  a=public.sales_b2b_import(org,'Fixture Person','Fixture HVAC','HVAC','https://fixture.invalid','person@example.invalid','+12025550174',false);
  c=(a->>'company')::uuid;p=(a->>'contact')::uuid;
  b=public.sales_b2b_import(org,'Fixture Person','Fixture HVAC','HVAC','https://fixture.invalid','person@example.invalid','+12025550174',false);
  if p is distinct from (b->>'contact')::uuid then raise exception 'Duplicate on retry';end if;
  b=public.sales_b2b_import(org,'Second Person','Fixture HVAC','HVAC','https://fixture.invalid','second@example.invalid','',false);
  if c is distinct from (b->>'company')::uuid or (select count(*) from public.sales_intake_research where company_id=c)<>1 then raise exception 'Company research duplicated';end if;
  perform public.sales_research_save(brief,c,'brief','{"match":"confirmed","evidence":[]}');
  payload=jsonb_build_object('at',now(),'outcome','Meeting booked','next','Founder introduction','due',now()+interval '1 day','speaker','Fixture Person','answer','Dispatch handles intake','appointment','Tuesday at 10');
  perform public.sales_lead_call(req,p,c,payload,'Qualified handoff');
  if not exists(select from public.sales_research_entries where company_id=c and kind='handoff' and sales_research_entries.payload->'saved_call'->>'answer'='Dispatch handles intake') then raise exception 'Handoff missing';end if;
  reset role;
  insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
  values(gen_random_uuid(),p,auth.uid(),'Call',now(),'CallHippo · Outgoing · Completed','{"source":"CallHippo"}') returning id into brief;
  set local role authenticated;
  req=gen_random_uuid();payload=payload||jsonb_build_object('activity',brief,'outcome','Left voicemail');
  perform public.sales_lead_call(req,p,c,payload,'Follow-up');
  perform public.sales_lead_call(req,p,c,payload,'Follow-up');
  if (select count(*) from public.sales_tasks where activity_id=brief)<>1 or (select details->>'rep_outcome' from public.sales_activities where id=brief)<>'Left voicemail' then raise exception 'CallHippo annotation retry failed';end if;
  b=public.sales_b2b_import(org,'Property Agent','Fixture Realty','U.S. Real Estate','https://property.invalid','agent@example.invalid','',false);
  if b->>'status'<>'Imported' then raise exception 'Real estate intake failed';end if;
end $$;
-- This runs after the access and ownership contracts. No provider requests.
create role anka_design_only;
create or replace function auth.role() returns text language sql as $$select 'authenticated'::text$$;
create table sales_private.agent_mailboxes(id uuid,org_id uuid,actor_id uuid);
create table sales_private.agent_mail(id uuid,mailbox_id uuid,contact_id uuid,direction text,state text,subject text,body text);
create table sales_private.voice_attempt(id uuid,org uuid,agent uuid,contact uuid,transcript_consent timestamptz);
create table sales_private.voice_lines(attempt uuid,spoken_at timestamptz,event_id text,track text,line text);
create table sales_private.delivery_intake(org uuid,deal uuid primary key,receiver uuid,package jsonb,accepted_at timestamptz,project uuid,sent_by uuid,sent_at timestamptz default now(),due date,kickoff uuid);
create function sales_private.business_outcome(jsonb) returns text language sql as $$select $1->>'outcome'$$;
\ir board-support.sql
\ir ../../supabase/migrations/20261221200300_sales_inbox.sql
\ir ../../supabase/migrations/20261221200400_sales_pipeline_desk.sql


do $$
declare
 o uuid=private.people_org(); own uuid='00000000-0000-0000-0000-000000000002';
 mgr uuid='00000000-0000-0000-0000-000000000003'; rep uuid='00000000-0000-0000-0000-000000000004';
 a uuid=gen_random_uuid(); b uuid=gen_random_uuid(); c uuid=gen_random_uuid(); m uuid=gen_random_uuid();
 project_key uuid=gen_random_uuid(); kickoff_id uuid;
 req uuid; deal_id uuid; payload jsonb; desk jsonb; rev int; addr uuid=gen_random_uuid();
begin
 perform set_config('test.actor',own::text,true);
 insert into public.sales_pipelines values(a,o,'Sphere'),(b,o,'Diversify');
 insert into public.sales_stages(id,pipeline_id,outcome,position) values(gen_random_uuid(),a,'open',1),(gen_random_uuid(),a,'won',2);
 insert into public.sales_records(id,organization_id,kind,owner_id,name) values(c,o,'contact',rep,'Sample');
 perform public.sales_save_business_access(o,a,mgr,array['manage'],0);
 perform public.sales_save_business_access(o,a,rep,array['discovery','pricing','proposal','negotiation','close','handoff'],0);
 assert public.sales_save_catalog(o,a,array['Website','SEO'],mgr,0)=1;
 assert public.sales_save_catalog(o,b,array['Engineering'],own,0)=1;
 assert jsonb_array_length(public.sales_catalog_team(o))>=2;
 perform set_config('test.actor',rep::text,true);
 begin perform public.sales_save_catalog(o,b,array['Fake'],own,1); raise exception 'Agent changed pricing catalog';
 exception when insufficient_privilege then null;end;
 req=gen_random_uuid();
 payload='{"op":"log","kind":"LinkedIn","note":"Manual reply","direction":"incoming"}';
 perform public.sales_work_action(c,req,payload);
 perform public.sales_work_action(c,req,payload);
 assert (select count(*) from public.sales_activities where record_id=c)=1;
 assert (select channel from sales_private.waiting_reply(c))='LinkedIn';
 assert public.sales_work_board(o,c)#>>'{rows,0,reply_channel}'='LinkedIn';
 assert jsonb_array_length(public.sales_work_board(o)->'businesses')>=2;
 assert public.sales_communications(o,c,'Incoming')#>>'{0,kind}'='LinkedIn';
 perform public.sales_work_action(c,gen_random_uuid(),payload||'{"direction":"outgoing"}');
 assert not exists(select from sales_private.waiting_reply(c));
 insert into public.sales_activities(record_id,kind,occurred_at,details) values(c,'Email',now()-interval '1 hour','{"direction":"in"}');
 insert into public.sales_activities(id,record_id,kind,occurred_at,details) values(addr,c,'Email',now(),'{"direction":"out"}');
 assert (select channel from sales_private.waiting_reply(c))='Email';
 insert into sales_private.agent_mail(id,contact_id,direction,state) values(addr,c,'out','accepted');
 assert not exists(select from sales_private.waiting_reply(c));
 payload=jsonb_build_object('op','book','owner',rep,'pipeline',a,'due',now()+interval '1 day','end',now()+interval '25 hours',
  'zone','UTC','invite','pending','problem','rebuild','answer','sample','step','discovery');
 begin
  perform public.sales_work_action(c,gen_random_uuid(),payload||jsonb_build_object('owner',mgr,'pipeline',b));
  raise exception 'Wrong business closer';
 exception when insufficient_privilege then null;end;
 perform public.sales_work_action(c,m,payload);
 select revision into rev from sales_private.sales_meetings where id=m;
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','accept','meeting',m,'revision',rev));
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','held','meeting',m,'revision',rev+1,'note','verified'));
 payload=jsonb_build_object('op','qualify','meeting',m,'revision',rev+2,'note','approved scope','due',now()+interval '1 day',
  'catalog_revision',1,'service','Engineering','amount','240','currency','USD');
 begin
  perform public.sales_work_action(c,gen_random_uuid(),payload);raise exception 'Wrong service qualified';
 exception when raise_exception then if sqlerrm not like 'Check the current service%' then raise;end if;end;
 perform public.sales_work_action(c,gen_random_uuid(),payload||'{"service":"SEO"}');
 select deal into deal_id from sales_private.sales_meetings where id=m;
 req=gen_random_uuid();
 assert public.sales_save_proposal(o,deal_id,0,req,'Offer v1')=1;
 assert public.sales_save_proposal(o,deal_id,0,req,'Offer v1')=1;
 begin perform public.sales_save_proposal(o,deal_id,0,gen_random_uuid(),'Out of date');raise exception 'Stale proposal';
 exception when serialization_failure then null;end;
 select e into desk from jsonb_array_elements(public.sales_pipeline_desk(o)) e where e->>'id'=a::text;
 assert desk#>>'{deals,0,proposal,content}'='Offer v1' and desk#>>'{deals,0,service}'='SEO';
 assert desk->>'summary' is null;
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','decision','decision','proposal','meeting',m,'revision',rev+3,'note','sent externally','due',now()+interval '1 day'));
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','decision','decision','negotiation','meeting',m,'revision',rev+4,'note','scope','due',now()+interval '2 days'));
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','decision','decision','won','meeting',m,'revision',rev+5,'note','accepted'));
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','request_handoff','meeting',m,'revision',rev+6,'note','review'));
 perform set_config('test.actor',mgr::text,true);
 assert jsonb_array_length(public.sales_work_board(o)->'deals')>=1;
 assert not exists(select from jsonb_array_elements(public.sales_work_board(o)->'businesses') e where e->>'id'=b::text);
 assert not exists(select from jsonb_array_elements(public.sales_pipeline_desk(o)) e where e->>'id'=b::text);
 select e into desk from jsonb_array_elements(public.sales_pipeline_desk(o)) e where e->>'id'=a::text;
 assert desk#>>'{summary,held}'='1' and desk#>>'{deals,0,state}'='won' and desk#>>'{deals,0,requested}' is not null;
 assert public.sales_delivery('details',deal_id)#>>'{approval_notes,0}'='review';
 assert public.sales_delivery('details',deal_id)->>'configured_receiver'=mgr::text;
 perform set_config('test.actor',own::text,true);
 insert into public.projects values(project_key,'Practice project');
 insert into public.sales_handoffs values(deal_id,project_key,'{}');
 insert into private.sphere_eligible_managers values(project_key,o,mgr),(project_key,o,own);
 payload=jsonb_build_object('receiver',mgr,'scope','SEO','commitments','Review plan','stakeholders','Buyer','due',current_date+7);
 begin
  perform public.sales_delivery('submit',deal_id,payload||jsonb_build_object('receiver',own));
  raise exception 'Wrong receiver';
 exception when raise_exception then if sqlerrm not like 'Choose the configured%' then raise;end if;end;
 perform public.sales_delivery('submit',deal_id,payload);
 perform public.sales_delivery('submit',deal_id,payload);
 assert (select count(*) from sales_private.delivery_intake where deal=deal_id and package->>'service'='SEO')=1;
 assert (select count(*) from public.notifications where entity_id=deal_id)=1;
 perform set_config('test.actor',mgr::text,true);
 assert public.sales_delivery('inbox')#>>'{0,package,business}'='Sphere';
 perform public.sales_delivery('return',deal_id,'{"reason":"Include the reporting date","revision":0}');
 assert public.sales_delivery('inbox')#>>'{0,return_reason}'='Include the reporting date';
 begin
  perform public.sales_delivery('accept',deal_id);
  raise exception 'Accepted a returned package';
 exception when serialization_failure then null;end;
 perform set_config('test.actor',rep::text,true);
 assert public.sales_pipeline_desk(o)::text like '%Include the reporting date%';
 perform public.sales_delivery('correct',deal_id,'{"reason":"Report due on Friday","revision":1}');
 begin
  perform public.sales_delivery('correct',deal_id,'{"reason":"Other","revision":1}');
  raise exception 'Correction replayed';
 exception when serialization_failure then null;end;
 perform set_config('test.actor',mgr::text,true);
 assert public.sales_delivery('inbox')#>>'{0,correction}'='Report due on Friday';
 begin
  perform public.sales_delivery('accept',deal_id,'{"revision":0}');
  raise exception 'Accepted an old version';
 exception when serialization_failure then null;end;
 kickoff_id=(public.sales_delivery('accept',deal_id,'{"revision":2}')->>'kickoff')::uuid;
 assert kickoff_id is not null and (public.sales_delivery('accept',deal_id,'{"revision":2}')->>'kickoff')::uuid=kickoff_id;
 assert (select count(*) from public.tasks where project_id=project_key and assigned_to=mgr)=1;
 perform set_config('test.actor',own::text,true);
 perform public.sales_save_business_access(o,a,rep,'{}',1);
 perform set_config('test.actor',rep::text,true);
 assert public.sales_pipeline_desk(o)::text not like '%Offer v1%';
 assert not public.sales_visible_stage(o,(select stage_id from public.sales_records where id=deal_id),rep);
end $$;
\ir rollout-check.sql

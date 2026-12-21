-- Runs inside the synthetic business access transaction.
create role service_role;
create table public.sales_merges(source_id uuid primary key,kept_id uuid);
create table public.sales_import_rows(organization_id uuid,user_id uuid,file_key text,row_number int,record_id uuid);
create table sales_private.acquisition_policies(org_id uuid,agent_id uuid,sector text,city text,generation_state text,enabled boolean);
create or replace function sales_private.sales_stopped(uuid,uuid,jsonb,text) returns bool language sql as $$
 select coalesce(($3->>$4)='true',false)
$$;
create function sales_private.prospect_keys(jsonb) returns text[] language sql as $$
 select array_remove(array[$1->>'email'],null)
$$;
create function sales_private.sales_keys(jsonb) returns text[] language sql as $$
 select array_remove(array[$1->>'email'],null)
$$;
\ir ../../supabase/migrations/20261221200200_sales_customer_relationships.sql

do $$
declare
 o uuid=private.people_org(); own uuid='00000000-0000-0000-0000-000000000002';
 mgr uuid='00000000-0000-0000-0000-000000000003'; rep uuid='00000000-0000-0000-0000-000000000004';
 second_rep uuid=gen_random_uuid(); a uuid; b uuid; c uuid=gen_random_uuid(); firm uuid=gen_random_uuid();
 duplicate_id uuid=gen_random_uuid(); kept_id uuid=gen_random_uuid(); x uuid; y uuid; req uuid=gen_random_uuid(); due timestamptz=now()+interval '1 day'; result jsonb; body jsonb;
begin
 select id into a from public.sales_pipelines where name='A';
 select id into b from public.sales_pipelines where name='B';
 perform set_config('test.actor',own::text,true);
 update public.organization_memberships set status='active' where user_id=mgr;
 perform public.sales_save_business_access(o,a,mgr,array['manage'],2);
 insert into auth.users(id,email) values(second_rep,'second@example.test');
 insert into sales_private.invitations values(o,second_rep,'rep');
 insert into sales_private.acquisition_policies values(o,rep,'HVAC','Austin','TX',true),(o,second_rep,'HVAC','Dallas','TX',true);
 insert into public.sales_records(id,organization_id,kind,owner_id,name,details)
 values(c,o,'contact',null,'Customer','{"brief":"legacy secret","phone":true}'),(firm,o,'company',own,'Example Ltd','{}');
 insert into public.sales_relations values(c,firm,'company');
 assert public.sales_relationships(o,null,'',0)->'rows'='[]'::jsonb;
 body=jsonb_build_object('op','assign','contact',c,'pipeline',a,'agent',rep,'territory','HVAC · Austin · TX','note','Reviewed A');
 x=public.sales_relationship_action(o,req,body);
 assert public.sales_relationship_action(o,req,body)=x;
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body);
  raise exception 'Duplicate reassigned';
 exception when unique_violation then null; end;
 y=public.sales_relationship_action(o,gen_random_uuid(),body||jsonb_build_object('pipeline',b,'agent',second_rep,'territory','HVAC · Dallas · TX','note','Private B'));
 update public.sales_records set details=details||'{"email":"shared@example.test"}' where id=c;
 result=public.sales_contact_intake(o,'[{"name":"Another name","email":"shared@example.test"}]');
 assert result->>'skipped'='1' and result->>'added'='0' and result::text not like '%'||c::text||'%';
 assert public.sales_import_row(o,'contact',repeat('a',64),1,'New Name','{"email":"shared@example.test"}',null,null,true)->>'status'='Duplicate or restricted';
 assert (select count(*) from public.sales_records where details->>'email'='shared@example.test')=1;
 insert into public.sales_records(id,organization_id,kind,owner_id,name,details)
 values(duplicate_id,o,'contact',null,'Another candidate','{"email":"shared@example.test"}');
 assert jsonb_array_length(public.sales_relationship_review(o,duplicate_id)->'matches')=1;
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body||jsonb_build_object('contact',duplicate_id));
  raise exception 'Skipped duplicate review';
 exception when serialization_failure then null;end;
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body||jsonb_build_object('contact',duplicate_id,'territory','Old territory'));
  raise exception 'Stale territory';
 exception when serialization_failure then null;end;
 assert (select owner_id is null from public.sales_records where id=c);
 perform set_config('test.actor',rep::text,true);
 result=public.sales_relationships(o,null,'example',0);
 assert jsonb_array_length(result->'rows')=1 and result#>>'{rows,0,company}'='Example Ltd';
 assert result::text not like '%legacy secret%' and result::text not like '%'||c::text||'%';
 assert public.sales_relationships(o,y,'',0)->'rows'='[]'::jsonb;
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body||jsonb_build_object('pipeline',b));
  raise exception 'Agent assignment allowed';
 exception when insufficient_privilege then null; end;
 body=jsonb_build_object('op','promise','id',x,'revision',1,'due',due,'note','A commitment');
 req=gen_random_uuid();
 perform public.sales_relationship_action(o,req,body);
 assert public.sales_relationship_action(o,req,body)=x;
 perform public.sales_relationship_action(o,gen_random_uuid(),jsonb_build_object('op','note','id',x,'revision',2,'note','Review outcome'));
 assert public.sales_relationship_promises(o)=1;
 result=public.sales_relationships(o,x,'',0);
 begin
  update public.sales_records set archived=true where id=c;
  raise exception 'Archived open promise';
 exception when raise_exception then if sqlerrm not like 'Review outstanding%' then raise;end if; end;
 assert (result#>>'{rows,0,due}')::timestamptz=due and (result#>>'{rows,0,phone_stop}')::boolean;
 assert result::text not like '%Private B%';
 perform set_config('test.actor',mgr::text,true);
 assert jsonb_array_length(public.sales_relationships(o,null,'',0)->'rows')=1;
 body=jsonb_build_object('op','transfer','id',y,'revision',1,'note','Reviewed','agent',second_rep,'territory','HVAC · Dallas · TX');
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body);
  raise exception 'Unauthorized pipeline';
 exception when insufficient_privilege then null; end;
 body=body||jsonb_build_object('id',x);
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),body);
  raise exception 'Stale owner change accepted';
 exception when serialization_failure then null; end;
 body=body||jsonb_build_object('revision',3);
 perform public.sales_relationship_action(o,gen_random_uuid(),body);
 perform set_config('test.actor',rep::text,true);
 assert public.sales_relationship_promises(o)=0;
 assert public.sales_relationships(o,x,'',0)->'rows'='[]'::jsonb;
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),jsonb_build_object('op','note','id',x,'revision',4,'note','stale'));
  raise exception 'Old owner retained write access';
 exception when insufficient_privilege then null; end;
 perform set_config('test.actor',second_rep::text,true);
 assert public.sales_relationship_promises(o)=1;
 result=public.sales_relationships(o,x,'',0);
 assert (result#>>'{rows,0,due}')::timestamptz=due and result#>>'{rows,0,promise}'='A commitment';
 assert result::text like '%Review outcome%' and result::text not like '%Private B%';
 perform public.sales_relationship_action(o,gen_random_uuid(),jsonb_build_object('op','resolve','id',x,'revision',4,'note','Outcome checked'));
 assert public.sales_relationships(o,x,'',0)#>>'{rows,0,due}' is null;
 perform public.sales_relationship_action(o,gen_random_uuid(),jsonb_build_object('op','hold','id',x,'revision',5,'note','Review consent'));
 begin
  perform public.sales_relationship_action(o,gen_random_uuid(),jsonb_build_object('op','promise','id',x,'revision',6,'note','blocked','due',due));
  raise exception 'Hold ignored';
 exception when insufficient_privilege then null; end;
 assert (public.sales_relationships(o,y,'',0)#>>'{rows,0,hold}')::boolean=false;
 perform set_config('test.actor',own::text,true);
 insert into public.sales_records(id,organization_id,kind,owner_id,name) values(kept_id,o,'contact',null,'Kept');
 insert into public.sales_merges values(c,kept_id);
 update public.sales_records set archived=true where id=c;
 assert (select count(*) from sales_private.customer_relationships where contact=kept_id)=2;
 assert public.sales_relationships(o,x,'',0)#>>'{rows,0,name}'='Kept';
 perform set_config('test.actor',second_rep::text,true);
 update sales_private.invitations set access_level='paused' where user_id=second_rep;
 begin
  perform public.sales_relationships(o,null,'',0);
  raise exception 'Paused user still reading';
 exception when insufficient_privilege then null;end;
end $$;
set local role anka_sales_only;
do $$ begin
 begin perform 1 from sales_private.customer_events; raise exception 'Direct history visible';
 exception when insufficient_privilege then null;end;
end $$;
reset role;

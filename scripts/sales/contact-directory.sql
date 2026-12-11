-- Disposable local database only; run as a database test administrator.
-- psql -v org=... -v manager=... -v agent_a=... -v agent_b=... -f scripts/sales/contact-directory.sql
-- Requires three claimed Sales-only fixture accounts with the indicated roles.
\set ON_ERROR_STOP on
begin;
select set_config('qa.org', :'org', true),set_config('qa.a', :'agent_a', true),set_config('qa.b', :'agent_b',true),set_config('qa.manager', :'manager',true);
set local role anka_sales_only;
do $test$
declare org uuid=current_setting('qa.org')::uuid; a uuid=current_setting('qa.a')::uuid; b uuid=current_setting('qa.b')::uuid; m uuid=current_setting('qa.manager')::uuid;
 prefix text='fixture-'||gen_random_uuid()::text; batch jsonb; self_id uuid; ids uuid[]; d jsonb; accepted boolean;
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
 assert public.sales_invited_role(org)='rep';
 self_id=(public.sales_contact_intake(org,jsonb_build_array(jsonb_build_object('name',prefix,'industry','Test sector','company','Fixture company','email',prefix||'@example.invalid')))->>'contact_id')::uuid;
 assert exists(select from public.sales_records where id=self_id and created_by=a and owner_id=a);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',m)::text,true);
 assert public.sales_invited_role(org)='manager';
 select jsonb_agg(jsonb_build_object('name',prefix||n,'email',prefix||n||'@example.invalid','industry',prefix,'company','Test company')) into batch from generate_series(1,1000) n;
 assert (public.sales_contact_intake(org,batch)->>'added')::int=1000;
 assert (public.sales_contact_intake(org,batch)->>'skipped')::int=1000;
 d=public.sales_contact_directory(org,prefix,'unassigned',m::text,0);
 assert (d->>'matched')::int=1000;
 select array_agg(value::uuid) into ids from jsonb_array_elements_text(d->'batch_ids');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
 assert not exists(select from public.sales_records where id=any(ids));
 accepted=false;
 begin perform public.sales_assign_unassigned(org,ids,a);accepted=true;exception when raise_exception then null;end;
 assert not accepted;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',m)::text,true);
 assert public.sales_assign_unassigned(org,ids[1:400],a)=400;
 accepted=false;
 begin perform public.sales_assign_unassigned(org,array[ids[1],ids[401]],b);accepted=true;exception when raise_exception then null;end;
 assert not accepted;
 assert public.sales_assign_unassigned(org,ids[401:1000],b)=600;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
 assert (public.sales_contact_directory(org,prefix,'',m::text,0)->>'matched')::int=400;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b)::text,true);
 assert (public.sales_contact_directory(org,prefix,'',m::text,0)->>'matched')::int=600;
 assert not exists(select from public.sales_records where id=self_id);
end $test$;
rollback;

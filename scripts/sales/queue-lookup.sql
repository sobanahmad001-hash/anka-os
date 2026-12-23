-- Synthetic read parity and key normalization checks in business-access-fixture.
savepoint queue_probe;
alter table sales_private.intel add primary key(subject);
alter table sales_private.prospects add unique(contact_id);
create temporary table queue_baseline(actor uuid,board jsonb,one_contact jsonb);
do $test$
declare
 o uuid=private.people_org(); c uuid; pool_id uuid=gen_random_uuid(); who uuid;
begin
 select id into strict c from public.sales_records where name='Bay';
 insert into sales_private.prospects(id,org_id,contact_id,state) values(pool_id,o,c,'assigned');
 insert into sales_private.intel(subject,org,fingerprint,state,pool,report,finished)
 values (c,o,'stale','ready',false,'{"marker":"stale"}',now()),(pool_id,o,'sample','ready',true,'{"marker":"pool"}',now());
 for who in select id from auth.users where id in ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000004') loop
  perform set_config('test.actor',who::text,true);
  insert into queue_baseline values(who,public.sales_focus_board(o),public.sales_work_board(o,c));
 end loop;
 assert (select count(*)=2 from queue_baseline);
end $test$;
\ir ../../supabase/migrations/20261223182000_sales_queue_subject_lookup.sql
do $test$
declare
 o uuid=private.people_org(); c uuid; before_row record;
begin
 assert sales_private.prospect_keys('{"phone":"1234567","main_phone":"1234567","email":" A@EXAMPLE.TEST ","website":"https://www.Example.test/page","place_id":"abc","license":"A-1"}')
    =array['e:a@example.test','g:abc','l:a1','p:1234567','w:example.test'];
 assert sales_private.prospect_keys('{}') is null;
 select id into strict c from public.sales_records where name='Bay';
 for before_row in select * from queue_baseline loop
  perform set_config('test.actor',before_row.actor::text,true);
  assert before_row.one_contact#>>'{rows,0,intel,report,marker}'='pool';
  assert public.sales_work_board(o,c)=before_row.one_contact;
  assert public.sales_focus_board(o)=before_row.board;
 end loop;
 update sales_private.intel set fingerprint='sample',report='{"marker":"direct"}' where subject=c;
 assert public.sales_work_board(o,c)#>>'{rows,0,intel,report,marker}'='direct';
 update sales_private.intel set org=gen_random_uuid();
 assert public.sales_work_board(o,c)#>'{rows,0,intel}'='null'::jsonb;
end $test$;
rollback to savepoint queue_probe;
release savepoint queue_probe;

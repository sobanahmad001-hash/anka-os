-- Included by call-reviews.sql in a rollback-only fixture. The reporting
-- contract below stands in for the separate manager operations module.
create function sales_private.operator_role(uuid,uuid) returns text language sql as $$select current_setting('test.level')$$;
create function public.sales_manager_ops(company uuid,days integer default 1) returns jsonb language plpgsql as $$
declare since_at timestamptz=now()-interval '1 day';
begin return (select to_jsonb(count(*)) from sales_private.call_reviews v where v.org=company
 and v.confirmed and v.insight is not null and v.consent_at between since_at and now());end $$;
\ir ../../supabase/migrations/20261230230000_sales_automatic_reviews.sql

do $test$
declare
 o uuid=gen_random_uuid(); rep uuid=gen_random_uuid(); c uuid=gen_random_uuid(); other uuid=gen_random_uuid();
 a uuid=gen_random_uuid(); b uuid=gen_random_uuid(); d uuid=gen_random_uuid(); q uuid=gen_random_uuid();
 token uuid=gen_random_uuid(); conn uuid=gen_random_uuid(); ctx jsonb; result jsonb; msg jsonb; ticket_ctx jsonb;
begin
 perform set_config('test.level','rep',true);perform set_config('test.actor',rep::text,true);
 assert not has_function_privilege('authenticated','public.sales_automatic_review(jsonb)','execute');
 assert not has_function_privilege('anka_sales_only','public.sales_automatic_review(jsonb)','execute');
 assert not has_function_privilege('anon','public.sales_automatic_review(jsonb)','execute');
 assert has_function_privilege('service_role','public.sales_automatic_review(jsonb)','execute');
 insert into public.organizations values(o);
 insert into sales_private.voice_route(org,agent,enabled) values(o,rep,true);
 insert into public.sales_research_provider values(o,conn,100,100);
 insert into public.sales_records(id,organization_id,owner_id,kind) values(c,o,rep,'contact');
 insert into sales_private.voice_attempt(id,org,agent,contact,destination,dialed,customer_leg)
 values(a,o,rep,c,'+12025550101',now(),'auto-out');
 ctx=jsonb_build_object('id',a,'company',o,'agent',rep,'incoming',false,'target',c);
 assert sales_automatic_review(ctx) is null;
 update sales_private.voice_attempt set answered=now() where id=a;
 assert sales_automatic_review(ctx)->>'phase'='manual';
 update sales_private.voice_route set automatic_reviews_since=now()+interval '1 second' where org=o;
 assert sales_automatic_review(ctx)->>'phase'='manual';
 assert not exists(select from sales_private.call_reviews where id=a);
 update sales_private.voice_route set automatic_reviews_since=now()-interval '1 second' where org=o;
 assert sales_automatic_review(ctx||jsonb_build_object('agent',other)) is null;
 assert sales_automatic_review(ctx||jsonb_build_object('company',other)) is null;
 update public.sales_records set owner_id=other where id=c;
 assert sales_automatic_review(ctx)->>'phase'='unavailable';
 update public.sales_records set owner_id=rep where id=c;
 result=sales_automatic_review(ctx);
 assert result->>'control'='auto-out' and result ? 'command';
 assert sales_automatic_review(ctx)='{"phase":"starting"}'::jsonb;
 assert (select automatic_at is not null and consent_at is null and not ai_consent from sales_private.call_reviews where id=a);
 assert sales_call_capture('start',ctx||'{"consent":true}') is null;
 assert sales_call_capture('confirmed',ctx||result) is not null;
 assert sales_automatic_review(ctx)='{"phase":"on"}'::jsonb;
 msg=jsonb_build_object('control','auto-out','event_id',gen_random_uuid(),'track','inbound','line','Rates please');
 assert sales_call_capture('line',msg||jsonb_build_object('time',now()-interval '1 minute')) is null;
 msg=msg||jsonb_build_object('time',clock_timestamp());
 perform sales_call_capture('line',msg);perform sales_call_capture('line',msg);
 perform sales_call_capture('line',msg||jsonb_build_object('event_id',gen_random_uuid(),'track','outbound','line','Tomorrow','time',clock_timestamp()+interval '1 second'));
 assert jsonb_array_length(sales_call_reviews(o,array[a],true)#>'{0,lines}')=2;
 update sales_private.call_reviews set last_line=now()-interval '1 minute' where id=a;
 perform sales_private.dispatch_call_reviews();
 assert (select state='waiting' from sales_private.call_reviews where id=a);
 update sales_private.voice_attempt set finished=now()-interval '1 minute' where id=a;
 perform sales_private.dispatch_call_reviews();
 select jsonb_build_object('ticket',ticket,'connection',conn,'ceiling',100) into ticket_ctx from sales_private.call_reviews where id=a;
 assert sales_call_review_worker('take',ticket_ctx)->>'transcript'=E'Rates please\nTomorrow';
 assert sales_call_review_worker('reserve',ticket_ctx)='true'::jsonb;
 assert sales_call_review_worker('finish',ticket_ctx||'{"actual":100,"review":{"summary":{"text":"Rates requested"}}}')='true'::jsonb;
 assert sales_call_reviews(o,array[a],true)#>>'{0,result,summary,text}'='Rates requested';
 assert sales_call_reviews(o,array[a],true)#>>'{0,at}' is not null;
 perform set_config('test.actor',other::text,true);
 assert sales_call_reviews(o,array[a],true)='[]'::jsonb;
 perform set_config('test.actor',rep::text,true);

 insert into sales_private.incoming_calls(id,org,picked,contact,claim,control) values(b,o,rep,c,token,'auto-in');
 ctx=jsonb_build_object('id',b,'company',o,'agent',rep,'incoming',true,'claim',token);
 assert sales_automatic_review(ctx) is null;
 update sales_private.incoming_calls set connected=now(),greeting=now() where id=b;
 assert sales_automatic_review(ctx) is null;
 update sales_private.incoming_calls set greeting=null where id=b;
 assert sales_automatic_review(ctx||jsonb_build_object('claim',other)) is null;
 result=sales_automatic_review(ctx);
 assert result->>'control'='auto-in';
 assert sales_call_capture('confirmed',ctx||result) is not null;
 perform sales_call_capture('line',msg||jsonb_build_object('control','auto-in','event_id',gen_random_uuid(),'time',clock_timestamp()));
 update sales_private.call_reviews set last_line=now()-interval '1 minute' where id=b;
 update sales_private.incoming_calls set ended=now()-interval '1 minute' where id=b;
 perform sales_private.dispatch_call_reviews();
 select jsonb_build_object('ticket',ticket,'connection',conn,'ceiling',1) into ticket_ctx from sales_private.call_reviews where id=b;
 assert sales_call_review_worker('take',ticket_ctx)->>'transcript'='Rates please';
 assert sales_call_review_worker('reserve',ticket_ctx)='false'::jsonb;
 assert sales_call_reviews(o,array[b],true)#>>'{0,state}'='budget';
 assert sales_call_reviews(o,array[b],true)#>>'{0,lines,0,text}'='Rates please';

 insert into sales_private.quick_targets(id,org,agent,phone) values(q,o,rep,'+12025550108');
 insert into sales_private.voice_attempt(id,org,agent,quick_id,destination,dialed,answered,customer_leg)
 values(d,o,rep,q,'+12025550108',now(),now(),'auto-quick');
 ctx=jsonb_build_object('id',d,'company',o,'agent',rep,'incoming',false);
 result=sales_automatic_review(ctx);
 assert result->>'control'='auto-quick';
 assert sales_call_capture('stop',ctx) is not null;
 assert sales_call_capture('confirmed',ctx||result) is null;
 assert sales_automatic_review(ctx)='{"phase":"off"}'::jsonb;
 assert sales_call_capture('line',msg||jsonb_build_object('control','auto-quick','time',clock_timestamp())) is null;
 assert not exists(select from sales_private.voice_attempt where org=o and recording);
end $test$;

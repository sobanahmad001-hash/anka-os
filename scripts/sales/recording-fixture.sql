-- Disposable fixture; the live base webhook predates the playback feature.
reset role;
alter table auth.users add column if not exists email text;
\ir ../../supabase/migrations/20261210160000_sales_callhippo.sql
\ir ../../supabase/migrations/20261210192000_sales_call_recordings.sql
do $$
declare org uuid='10000000-0000-4000-8000-000000000001'; actor uuid='20000000-0000-4000-8000-000000000004'; contact uuid; event jsonb; activity uuid;
begin
 update auth.users set email='recording-test@example.invalid' where id=actor;
 insert into public.sales_callhippo_connections values(org,repeat('b',64));
 insert into public.sales_records(organization_id,owner_id,kind,name,details) values(org,actor,'contact','Recording sample','{"phone":"+12025550181"}') returning id into contact;
 event=jsonb_build_object('type','call','callSid','audio-qa','callType','Outgoing','to','+12025550181','email','recording-test@example.invalid','time',now(),'status','Completed');
 perform public.sales_receive_callhippo(repeat('b',64),event);
 select activity_id into strict activity from public.sales_callhippo_receipts where call_sid='audio-qa';
 if activity is null then raise exception 'Missing fixture activity';end if;
 perform public.sales_receive_callhippo(repeat('b',64),event||'{"recordingUrl":"https://example.invalid/other.mp3"}');
 if exists(select from public.sales_call_recordings where activity_id=activity) then raise exception 'Unexpected media host';end if;
 perform public.sales_receive_callhippo(repeat('b',64),event||'{"recordingUrl":"https://callhippo-media.s3.amazonaws.com/fixture.mp3"}');
 if (select count(*) from public.sales_call_recordings where activity_id=activity)<>1 then raise exception 'Late recording missing';end if;
end $$;
set local role authenticated;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
do $$begin if exists(select from public.sales_call_recordings) then raise exception 'Recording visible to other rep';end if;end$$;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';
do $$begin if not exists(select from public.sales_call_recordings) then raise exception 'Administrator recording missing';end if;end$$;
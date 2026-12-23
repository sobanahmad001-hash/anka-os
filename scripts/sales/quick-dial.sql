-- Replace the review fixture's minimal voice tables with the actual routing stack.
drop table sales_private.voice_attempt,sales_private.voice_route;
drop function sales_private.voice_allowed(uuid,uuid);
create table sales_private.invitations(organization_id uuid,user_id uuid,access_level text);
alter table public.sales_activities add author_id uuid, add occurred_at timestamptz, add summary text, add details jsonb;
\ir ../../supabase/migrations/20261217222554_sales_voice_pilot.sql
\ir ../../supabase/migrations/20261220181000_sales_communications.sql
\ir ../../supabase/migrations/20261221232000_sales_telnyx_access.sql
alter table sales_private.voice_route add constraint sales_live_recording_off check(recording is false);
create table sales_private.prospects(org_id uuid,match_keys text[]);
create table sales_private.contact_inactivity(contact uuid,restored_at timestamptz);
create table sales_private.sales_stops(contact uuid,org uuid,channel text,keys text[],actor uuid);
create function sales_private.call_number(text) returns text language sql as $$select $1$$;
create function sales_private.customer_match(uuid,jsonb) returns boolean language sql as $$select false$$;
create or replace function sales_private.sales_stopped(uuid,uuid,jsonb,text) returns boolean language sql as $$
 select exists(select from sales_private.sales_stops where org=$1 and keys&&array['p:'||($3->>'phone')])$$;
create function public.sales_checked_phone(uuid) returns text language sql as $$select details->>'phone' from public.sales_records where id=$1$$;
create function public.sales_contact_intake(uuid,jsonb) returns jsonb language sql as $$
 insert into public.sales_records(id,organization_id,owner_id,kind,name,details)
 values(gen_random_uuid(),$1,auth.uid(),'contact',$2->0->>'name',$2->0) returning jsonb_build_object('contact_id',id)$$;
\ir ../../supabase/migrations/20261223190000_sales_quick_dial.sql

do $test$
declare
 o uuid=gen_random_uuid(); rep uuid=gen_random_uuid(); mgr uuid=gen_random_uuid(); c uuid=gen_random_uuid();
 num text='+12025550100'; known text='+12025550101'; a uuid=gen_random_uuid(); ticket uuid; ctx jsonb; saved uuid;
begin
 perform set_config('test.level','rep',true);perform set_config('test.actor',rep::text,true);
 insert into organizations values(o);
 insert into sales_private.voice_route(org,agent,enabled) values(o,rep,true);
 assert not has_table_privilege('authenticated','sales_private.quick_targets','select');
 assert not has_function_privilege('anon','public.sales_quick_history(uuid)','execute');
 assert sales_quick_dial(o,'+442025550100',true) ? 'blocked';
 assert sales_quick_dial(o,num)=jsonb_build_object('number',num);
 assert not exists(select from sales_private.quick_targets);
 insert into sales_records(id,organization_id,owner_id,kind,name,details) values(c,o,mgr,'contact','Example',jsonb_build_object('phone',known));
 assert sales_quick_dial(o,known,true)='{"blocked":true}';
 perform set_config('test.level','manager',true);perform set_config('test.actor',mgr::text,true);
 assert sales_quick_dial(o,known)->>'contact'=c::text;
 insert into sales_private.contact_inactivity values(c,null);
 assert sales_quick_dial(o,known,true) ? 'blocked';
 delete from sales_private.contact_inactivity;
 insert into sales_records(id,organization_id,owner_id,kind,name,details) values(gen_random_uuid(),o,rep,'contact','Other','{"main_phone":"(202) 555-0101"}');
 assert sales_quick_dial(o,known) ? 'blocked';
 perform set_config('test.level','rep',true);perform set_config('test.actor',rep::text,true);
 ticket=(sales_quick_dial(o,num,true)->>'ticket')::uuid;
 assert sales_voice_route(o,ticket)->>'destination'=num;
 insert into sales_private.prospects values(o,array['p:'||num]);
 assert sales_voice_route(o,ticket) is null;
 delete from sales_private.prospects;
 perform set_config('test.actor',mgr::text,true);
 assert sales_voice_route(o,ticket) is null;
 perform set_config('test.actor',rep::text,true);
 ctx=jsonb_build_object('agent',rep,'company',o,'target',ticket,'id',a,'destination',num);
 assert sales_voice_service('reserve',ctx)->>'quick_id'=ticket::text;
 perform sales_voice_service('event',ctx||jsonb_build_object('control','agent-leg','leg','agent','time',now(),'event','call.answered'));
 assert sales_voice_service('dial',ctx||'{"destination":"+12025550102"}') is null;
 assert sales_voice_service('dial',ctx)->>'dialed' is not null;
 assert sales_voice_service('dial',ctx) is null;
 perform sales_voice_service('event',ctx||jsonb_build_object('control','remote','leg','customer','time',now(),'event','call.answered'));
 assert sales_call_capture('start',ctx) is null;
 assert sales_call_capture('start',ctx||'{"consent":true}') is not null;
 assert jsonb_array_length(sales_call_reviews(o,array[a],true))=1;
 perform sales_voice_service('event',ctx||jsonb_build_object('control','remote','leg','customer','time',now()+interval '27 seconds','event','call.hangup'));
 assert sales_quick_history(o)#>>'{0,seconds}'='27';
 assert not exists(select from sales_records where organization_id=o and details->>'phone'=num);
 assert not exists(select from sales_activities where id=a);
 perform set_config('test.actor',mgr::text,true);
 assert sales_call_reviews(o,array[a],true)='[]';
 assert sales_quick_history(o)='[]';
 assert not sales_quick_outcome(o,a,'Connected','Not mine');
 perform set_config('test.actor',rep::text,true);
 assert sales_quick_outcome(o,a,'Connected','Checked');
 assert not sales_quick_outcome(o,a,'Busy','Changed');
 saved=sales_quick_add(o,num,'New','Sample');
 assert saved is not null and sales_quick_add(o,num,'New','Sample') is null;
 assert exists(select from sales_activities where id=a and record_id=saved and details->>'rep_notes'='Checked');
 assert exists(select from sales_private.call_reviews where id=a and contact=saved);
 assert sales_voice_route(o,ticket) is null;
 assert sales_voice_route(o,saved)->>'destination'=num;
 ticket=(sales_quick_dial(o,'+12025550103',true)->>'ticket')::uuid;
 update sales_private.quick_targets set expires=now()-interval '1 minute' where id=ticket;
 assert sales_voice_route(o,ticket) is null;
 a=gen_random_uuid();
 ticket=(sales_quick_dial(o,'+12025550104',true)->>'ticket')::uuid;
 insert into sales_private.voice_attempt(id,org,agent,quick_id,destination,dialed,stopped)
 values(a,o,rep,ticket,'+12025550104',now(),now());
 assert sales_quick_outcome(o,a,'Do not call','Opt out');
 assert sales_quick_dial(o,'+12025550104',true) ? 'blocked';
 assert sales_voice_route(o,ticket) is null;
 assert sales_quick_add(o,'+12025550104','Opt out','') is null;
 -- The normal saved-contact flow continues to write the timeline once.
 a=gen_random_uuid();
 ctx=jsonb_build_object('agent',rep,'company',o,'target',saved,'id',a,'destination',num);
 assert sales_voice_service('reserve',ctx)->>'contact'=saved::text;
 perform sales_voice_service('event',ctx||jsonb_build_object('control','saved-leg','leg','agent','time',now(),'event','call.answered'));
 assert sales_voice_service('dial',ctx)->>'dialed' is not null;
 assert exists(select from sales_activities where id=a and record_id=saved and details->>'outcome'='dialing');
 perform set_config('test.level','reader',true);
 begin perform sales_quick_dial(o,num);raise exception 'reader allowed';exception when insufficient_privilege then null;end;
end $test$;

alter table sales_private.incoming_calls add started timestamptz default now(),add expires timestamptz;
\ir ../../supabase/migrations/20261224130000_sales_phone_sessions.sql
do $phones$
declare
 o uuid=gen_random_uuid(); rep uuid=gen_random_uuid(); d uuid=gen_random_uuid(); rival uuid=gen_random_uuid();
 a uuid=gen_random_uuid(); c uuid=gen_random_uuid(); ctx jsonb; second jsonb;
begin
 perform set_config('test.level','rep',true);perform set_config('test.actor',rep::text,true);
 insert into organizations values(o);
 insert into sales_private.voice_route(org,agent,enabled) values(o,rep,true);
 insert into sales_records(id,organization_id,owner_id,kind,name) values(c,o,rep,'contact','Phone test');
 assert not has_table_privilege('authenticated','sales_private.phone_sessions','select');
 assert not has_function_privilege('authenticated','public.sales_voice_service(text,jsonb)','execute');
 assert sales_phone_team(o) is null;
 assert sales_phone_session(o,d,'Ready');
 assert not sales_phone_session(o,rival,'Ready');
 assert not sales_phone_session(o,rival,'release');
 assert sales_phone_session(o,d,'verify');
 ctx=jsonb_build_object('id',a,'company',o,'device',d,'agent',rep,'target',c,'destination','+12025550121');
 assert sales_voice_service('reserve',ctx||jsonb_build_object('device',rival)) is null;
 assert sales_voice_service('reserve',ctx) is not null;
 second=ctx||jsonb_build_object('id',gen_random_uuid(),'retry_of',a);
 assert sales_voice_service('reserve',second) is null;
 perform sales_voice_service('event',ctx||jsonb_build_object('control','agent','leg','agent','event','call.hangup','sip','480','time',now()));
 assert sales_voice_service('reserve',second||'{"destination":"+12025550122"}') is null;
 assert sales_voice_service('reserve',second)->>'retry_of'=a::text;
 perform sales_voice_service('event',second||jsonb_build_object('control','agent2','leg','agent','event','created','time',now()));
 assert sales_voice_service('dial',second)->>'dialed' is not null;
 assert sales_voice_service('dial',second) is null;
 perform sales_voice_service('event',second||jsonb_build_object('control','agent2','leg','agent','event','call.hangup','sip','480','time',now()));
 assert sales_voice_service('reserve',ctx||jsonb_build_object('id',gen_random_uuid(),'retry_of',second->>'id')) is null;
 begin perform sales_voice_service('reserve',second||jsonb_build_object('id',gen_random_uuid()));raise exception 'duplicate';exception when unique_violation then null;end;
 assert sales_phone_session(o,d,'release');
 assert sales_phone_session(o,rival,'Ready');
 perform set_config('test.level','manager',true);
 assert sales_phone_team(o)->0->>'calls'='1';
 assert sales_phone_team(o)->0->>'browser_code'='480';
 assert sales_phone_team(o)->0->>'usd' is null;
end $phones$;

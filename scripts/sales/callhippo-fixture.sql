-- Run only on a fresh disposable PostgreSQL database with psql -X -v ON_ERROR_STOP=1.
-- Surrounding Auth/organization contracts are minimal; all calling functions are real migrations.
begin;
create role anon;
create role authenticated;
create role service_role;
create role authenticator;
create role supabase_auth_admin;
create schema auth;
create table auth.users(id uuid primary key,email text,deleted_at timestamptz,banned_until timestamptz,last_sign_in_at timestamptz,raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}');
create table public.organizations(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated;
create function public.is_team_organization_member(org uuid) returns boolean language sql stable security definer as $$
 select exists(select from public.organization_memberships m where m.organization_id=org and m.user_id=auth.uid() and m.member_kind='team' and m.status='active')
$$;
create function public.has_organization_role(org uuid, roles text[]) returns boolean language sql stable security definer as $$
 select exists(select from public.organization_memberships m where m.organization_id=org and m.user_id=auth.uid() and m.status='active' and m.role=any(roles))
$$;
\ir ../../supabase/migrations/20261208210000_sales_records.sql
\ir ../../supabase/migrations/20261208210100_sales_activity_tasks.sql
\ir ../../supabase/migrations/20261208210200_sales_relations.sql
\ir ../../supabase/migrations/20261210160000_sales_callhippo.sql
create table public.sales_research_runs(mode text constraint sales_research_runs_mode_check check(mode in ('research','question')));
\ir ../../supabase/migrations/20261210192000_sales_call_recordings.sql
\ir ../../supabase/migrations/20261211001000_sales_manager_access.sql
\ir ../../supabase/migrations/20261211002000_sales_session_role.sql
\ir ../../supabase/migrations/20261211002500_sales_invitation_scope.sql
\ir ../../supabase/migrations/20261211004000_scoped_sales_permissions.sql
\ir ../../supabase/migrations/20261211134723_sales_team_management.sql
\ir ../../supabase/migrations/20261211235500_sales_manager_calls.sql

insert into public.organizations values('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
insert into auth.users(id,email) select ('20000000-0000-4000-8000-00000000000'||n)::uuid,'user'||n||'@anka.example' from generate_series(1,6) n;
insert into sales_private.invitations(organization_id,email,access_level,invited_by,user_id) select
 '10000000-0000-4000-8000-000000000001',email,case when right(id::text,1)='3' then 'manager' else 'rep' end,'20000000-0000-4000-8000-000000000004',id from auth.users where right(id::text,1) in ('1','2','3');
insert into public.organization_memberships values
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000004','team','active','system_owner'),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000005','team','active','contributor'),
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000006','team','active','contributor');
insert into public.sales_access values
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000005','rep'),
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000006','reader');
insert into public.sales_records(id,organization_id,kind,name,owner_id,details) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','contact','First contact','20000000-0000-4000-8000-000000000001','{"phone":"+12025550101"}'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','contact','Second rep contact','20000000-0000-4000-8000-000000000002','{"phone":"+12025550102"}'),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','contact','Same phone different person','20000000-0000-4000-8000-000000000001','{"phone":"+12025550101"}'),
 ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','contact','Other organization','20000000-0000-4000-8000-000000000005','{"phone":"+12025550105"}'),
 ('30000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','contact','Unique contact','20000000-0000-4000-8000-000000000001','{"phone":"+12025550105"}');
insert into public.sales_callhippo_connections values('10000000-0000-4000-8000-000000000001',repeat('a',64));
insert into public.sales_callhippo_receipts(organization_id,call_sid) values('10000000-0000-4000-8000-000000000001','legacy-unmatched');
\ir ../../supabase/migrations/20261215170100_sales_callhippo_readiness.sql

create function public.fixture_assert(ok boolean, message text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',message;end if;end$$;
create function public.fixture_error(statement text, expected text) returns void language plpgsql as $$
begin
 begin execute statement;exception when others then if position(expected in sqlerrm)>0 then return;end if;raise;end;
 raise exception 'Expected failure containing: %',expected;
end $$;
create table public.fixture_state(tag text primary key,data jsonb);
grant select,insert,update on public.fixture_state to authenticated,anka_sales_only,service_role;

set local role anka_sales_only;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
select public.fixture_assert((public.sales_callhippo_readiness('10000000-0000-4000-8000-000000000001')->>'calling_enabled')::boolean=false,'Calling was enabled by migration');
select public.fixture_error($q$select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','provider-1','agent1@callhippo.example','+12025550199')$q$,'Sales manager');
select public.fixture_assert(not has_function_privilege(current_user,'public.sales_callhippo_claim(uuid,uuid,uuid,uuid,text)','execute'),'Rep can directly dispatch');
select public.fixture_assert(not has_function_privilege(current_user,'public.sales_callhippo_configure(uuid,text,boolean)','execute'),'Rep can enable provider calling');
select public.fixture_error('select * from sales_private.callhippo_agents','permission denied');
select public.fixture_error($q$select public.sales_callhippo_readiness('10000000-0000-4000-8000-000000000002')$q$,'Sales access');

set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000003';
select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','provider-1','agent1@callhippo.example','+12025550199');
select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','provider-2','agent2@callhippo.example','+12025550198');
select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','provider-manager','manager@callhippo.example','+12025550197');
select public.fixture_error($q$select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','provider-1','agent2@callhippo.example','+12025550198')$q$,'duplicate key');
select public.fixture_error($q$select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000005','provider-other','other@callhippo.example','+12025550196')$q$,'active Sales user');

set local role service_role;
select public.fixture_error($q$select public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','fixture-contract')$q$,'REST calling');
select public.sales_callhippo_configure('10000000-0000-4000-8000-000000000001','fixture-contract',true);
select public.fixture_error($q$select public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000001','fixture-contract')$q$,'Assigned contact');
insert into public.fixture_state values('first',public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','fixture-contract'));
select public.fixture_assert((data->>'should_dispatch')::boolean,'First attempt did not claim dispatch') from public.fixture_state where tag='first';
select public.fixture_assert((public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','fixture-contract')->>'should_dispatch')::boolean=false,'Retry redispatched');
select public.fixture_error($q$select public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000001','fixture-contract')$q$,'another contact');
select public.fixture_error($q$select public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000002','fixture-contract')$q$,'current call');
select public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','uncertain') from public.fixture_state where tag='first';
select public.fixture_error($q$select public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000009','fixture-contract')$q$,'current call');

set local role anka_sales_only;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
select public.fixture_error($q$select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','No answer','Not finished')$q$,'current call');
select public.fixture_assert(public.sales_callhippo_readiness('10000000-0000-4000-8000-000000000001')#>>'{active_attempt,contact_id}'='30000000-0000-4000-8000-000000000001','Readiness lost contact association');
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000003';
select public.fixture_error($q$select public.sales_configure_callhippo_agent('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','provider-new','changed@callhippo.example','+12025550199')$q$,'active call');

set local role service_role;
select public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','known-sid') from public.fixture_state where tag='first';
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','known-sid','from','+12025550199','to','+12025550101','status','Completed','startTime',now(),'email','unmapped-owner@callhippo.example','durationSeconds',25,'recordingUrl','https://callhippo-media.s3.amazonaws.com/fixture.mp3'));
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','known-sid','from','+12025550199','to','+12025550101','status','Completed','startTime',now(),'email','unmapped-owner@callhippo.example'));
select public.fixture_assert(public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','known-sid')->>'state'='completed','Late API success regressed terminal state') from public.fixture_state where tag='first';
reset role;
select public.fixture_assert((select count(*)=1 from public.sales_activities where kind='Call'),'Known call duplicated');
select public.fixture_assert((select record_id='30000000-0000-4000-8000-000000000001' from public.sales_activities where details->>'call_sid'='known-sid'),'Same-number contact received wrong call');
select public.fixture_assert((select count(*)=1 from public.sales_call_recordings),'Recording not attached');

set local role anka_sales_only;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
insert into public.fixture_state select 'outcome',public.sales_save_call_outcome('60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Callback requested','Discuss next week','2026-12-20 12:00Z',id) from public.sales_activities where details->>'call_sid'='known-sid';
select public.fixture_assert(public.sales_save_call_outcome('60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Callback requested','Discuss next week','2026-12-20 12:00Z',(data->>'activity_id')::uuid)=data,'Outcome retry changed its receipt') from public.fixture_state where tag='outcome';
select public.fixture_error($q$select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','No answer','Changed')$q$,'Changed outcome retry');
select public.fixture_error($q$select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','No answer','Other owner')$q$,'Assigned contact');
select public.fixture_error($q$select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','No answer','Wrong contact',null,(select (data->>'activity_id')::uuid from public.fixture_state where tag='outcome'))$q$,'your CallHippo call');
select public.fixture_error($q$select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000004','30000000-0000-4000-8000-000000000005','Callback requested','No date')$q$,'follow-up date');
select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000005','30000000-0000-4000-8000-000000000005','Not interested','Manual outcome only');
select public.sales_save_call_outcome('60000000-0000-4000-8000-000000000005','30000000-0000-4000-8000-000000000005','Not interested','Manual outcome only');
reset role;
select public.fixture_assert((select count(*)=1 from public.sales_activities where kind='Note'),'Manual outcome did not remain one Note');
select public.fixture_assert((select count(*)=1 from public.sales_tasks),'Outcome retry duplicated task');
update sales_private.invitations set access_level='paused' where user_id='20000000-0000-4000-8000-000000000001';
set local role anka_sales_only;
select public.fixture_error($q$select public.sales_callhippo_readiness('10000000-0000-4000-8000-000000000001')$q$,'Sales access');
reset role;
update sales_private.invitations set access_level='rep' where user_id='20000000-0000-4000-8000-000000000001';

-- A webhook before API binding waits for the exact SID, even if current phone matching is unique.
set local role service_role;
insert into public.fixture_state values('early',public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000002','fixture-contract'));
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','early-sid','from','+12025550199','to','+12025550101','status','No Answer','startTime',now(),'email','agent1@callhippo.example','recordingUrl','https://callhippo-media.s3.amazonaws.com/early.mp3'));
reset role;
select public.fixture_assert((select outcome='awaiting_call_binding' and activity_id is null from public.sales_callhippo_receipts where call_sid='early-sid'),'Early call did not wait for its exact API binding');
set local role service_role;
select public.fixture_assert(public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','early-sid')->>'state'='completed','Early webhook did not reconcile') from public.fixture_state where tag='early';
reset role;
select public.fixture_assert((select record_id='30000000-0000-4000-8000-000000000003' from public.sales_activities where details->>'call_sid'='early-sid'),'API bind picked wrong same-number contact');
select public.fixture_assert((select count(*)=2 from public.sales_call_recordings),'Early recording was lost');

-- A unique-phone early callback also waits, and legacy unmatched calls remain untouched.
set local role service_role;
insert into public.fixture_state values('unique',public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000005','40000000-0000-4000-8000-000000000003','fixture-contract'));
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','unique-sid','from','+12025550199','to','+12025550105','status','Completed','startTime',now(),'email','agent1@callhippo.example'));
select public.fixture_assert(public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','unique-sid')->>'state'='completed','Previously logged early webhook not attached') from public.fixture_state where tag='unique';
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','legacy-unmatched','from','+12025550199','to','+12025550105','status','Completed','startTime',now(),'email','agent1@callhippo.example'));
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','conflicting-agent','from','+12025550199','to','+12025550105','status','Completed','startTime',now(),'email','agent1@callhippo.example','extraParams',jsonb_build_object('agentId','provider-2')));
reset role;
select public.fixture_assert((select processing_version=0 and activity_id is null and outcome='unmatched' from public.sales_callhippo_receipts where call_sid='legacy-unmatched'),'Legacy receipt was automatically assigned');
select public.fixture_assert((select outcome='ambiguous_agent' and activity_id is null from public.sales_callhippo_receipts where call_sid='conflicting-agent'),'Conflicting provider identities were guessed');
select public.fixture_assert((select count(*)=0 from public.sales_activities where record_id='30000000-0000-4000-8000-000000000004'),'Webhook crossed organization boundary');

-- Terminal events release the active call even when manual logging requires review.
set local role service_role;
insert into public.fixture_state values('manual',public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000005','40000000-0000-4000-8000-000000000004','fixture-contract'));
select public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','manual-review-sid') from public.fixture_state where tag='manual';
reset role;
insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details) values('70000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','Call',now(),'Already logged manually','{}');
set local role service_role;
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','manual-review-sid','from','+12025550199','to','+12025550105','status','Completed','startTime',now(),'email','agent1@callhippo.example'));
reset role;
select public.fixture_assert((select outcome='manual_call_review' and activity_id is null from public.sales_callhippo_receipts where call_sid='manual-review-sid'),'Manual call review lost');
select public.fixture_assert((select state='completed' from sales_private.callhippo_attempts where call_sid='manual-review-sid'),'Verified final call remained locked after manual review');
select public.fixture_assert(not has_function_privilege('anon','public.sales_callhippo_readiness(uuid)','execute'),'Anonymous readiness access');
select public.fixture_assert(not has_function_privilege('anka_sales_only','public.sales_receive_callhippo(text,jsonb)','execute'),'Agent can forge webhook');

-- Editing the phone during dispatch must not move the callback to another contact.
insert into public.sales_records(id,organization_id,kind,name,owner_id,details) values
 ('30000000-0000-4000-8000-000000000060','10000000-0000-4000-8000-000000000001','contact','Dispatch target','20000000-0000-4000-8000-000000000001','{"phone":"+12025550160"}'),
 ('30000000-0000-4000-8000-000000000061','10000000-0000-4000-8000-000000000001','contact','Different contact','20000000-0000-4000-8000-000000000001','{"phone":"+12025550161"}');
set local role service_role;
insert into public.fixture_state values('edit-race',public.sales_callhippo_claim('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000060','40000000-0000-4000-8000-000000000060','fixture-contract'));
reset role;
update public.sales_records set details='{"phone":"+12025550162"}' where id='30000000-0000-4000-8000-000000000060';
update public.sales_records set details='{"phone":"+12025550160"}' where id='30000000-0000-4000-8000-000000000061';
set local role service_role;
select public.sales_receive_callhippo(repeat('a',64),jsonb_build_object('type','call','callType','Outgoing','callSid','edit-race-sid','from','+12025550199','to','+12025550160','status','Completed','startTime',now(),'email','agent1@callhippo.example'));
reset role;
select public.fixture_assert((select outcome='awaiting_call_binding' and activity_id is null and pending_event is not null from public.sales_callhippo_receipts where call_sid='edit-race-sid'),'Phone-edit callback was attributed before exact SID binding');
set local role service_role;
update public.fixture_state set data=public.sales_callhippo_settle((data->>'attempt_id')::uuid,'20000000-0000-4000-8000-000000000001','initiated','edit-race-sid') where tag='edit-race';
reset role;
select public.fixture_assert((select record_id='30000000-0000-4000-8000-000000000060' from public.sales_activities where details->>'call_sid'='edit-race-sid'),'Phone edit moved the call away from the original dispatch contact');
select public.fixture_assert((select data->>'state'='completed' from public.fixture_state where tag='edit-race'),'Phone-edit callback left its attempt unresolved');
set local role anka_sales_only;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
select public.fixture_assert(public.sales_callhippo_attempt_status('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000060')->>'state'='completed','Own terminal request status not visible');
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
select public.fixture_assert(public.sales_callhippo_attempt_status('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000060') is null,'Rep can see another caller request');
reset role;
select public.fixture_assert(not has_function_privilege('anon','public.sales_callhippo_attempt_status(uuid,uuid)','execute'),'Anonymous attempt status');
\ir telnyx-access.sql
rollback;
\ir operations-fixture.sql
\ir call-reviews.sql

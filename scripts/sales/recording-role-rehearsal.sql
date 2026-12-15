begin;
do $verify$
declare o uuid='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'; a uuid; c uuid; manager uuid; rid uuid=gen_random_uuid(); sid text=gen_random_uuid()::text; event jsonb; h text; act uuid; mock text=gen_random_uuid()::text; payload jsonb;
begin
select id into strict a from sales_private.contact_agents(o) agent where not exists(select from sales_private.callhippo_agents m where m.user_id=agent.id and m.organization_id=o) limit 1;
select user_id into strict manager from sales_private.invitations where organization_id=o and access_level='manager' and user_id is not null limit 1;
select token_hash into strict h from public.sales_callhippo_connections where organization_id=o;
perform set_config('request.jwt.claim.sub',manager::text,true);
perform public.sales_configure_callhippo_agent(o,a,mock,mock||'@example.invalid','+12025550187');
perform set_config('request.jwt.claim.sub',a::text,true);
c=(public.sales_contact_intake(o,jsonb_build_array(jsonb_build_object('name','Rehearsal synthetic','email',mock||'@example.invalid','phone','+12025550186','source','Test rollback')))->>'contact_id')::uuid;
set constraints all immediate;
event=jsonb_build_object('type','call','callSid',sid,'callType','outgoing','status','completed','to','+12025550186','startTime',now(),'durationSeconds',35,'email',mock||'@example.invalid','extraParams',jsonb_build_object('agentId',mock),'recordingUrl','https://callhippo.com/synthetic-test');
perform public.sales_receive_callhippo(h,event);perform public.sales_receive_callhippo(h,event);
select id into strict act from public.sales_activities where record_id=c and kind='Call';
payload=jsonb_build_object('kind','Call','op','log','provider',act,'outcome','Callback requested','due',now()+interval '1 hour');
perform public.sales_work_action(c,rid,payload);
perform public.sales_work_action(c,rid,payload);
if (select count(*) from public.sales_tasks where activity_id=act and work_type='promise')<>1 then raise exception 'Duplicate or missing callback';end if;
if not exists(select from public.sales_call_recordings where activity_id=act) then raise exception 'Recording missing';end if;
perform set_config('app.check_act',act::text,true);
perform set_config('app.check_mgr',manager::text,true);
begin
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','log','kind','Call','outcome','Connected'));
 raise exception 'duplicate manual call accepted';
exception when others then if sqlerrm not like 'A provider call already exists%' then raise;end if;end;
end $verify$;
set local role anka_sales_only;
do $acl$
begin
if exists(select from public.sales_call_recordings where activity_id=current_setting('app.check_act')::uuid) then raise exception 'Rep recording visible';end if;
perform set_config('request.jwt.claim.sub',current_setting('app.check_mgr'),true);
if not exists(select from public.sales_call_recordings where activity_id=current_setting('app.check_act')::uuid) then raise exception 'Manager recording missing';end if;
end $acl$;
select 1 provider_role_pass;
rollback;
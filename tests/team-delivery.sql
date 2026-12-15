-- Uses the assigned-card rollback fixture. No provider calls, real keys or media.
-- CHECKS
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
insert into private.marketing_facebook_publish_accounts values(md5('org')::uuid,md5('Joined')::uuid,'12','Pilot','test-cipher','test-iv');
update public.tasks set due_date=current_date+2 where id=md5('cal')::uuid;
insert into public.tasks(id,project_id,organization_id,department_id,status,title,assigned_to)
 values(md5('creative')::uuid,md5('Joined')::uuid,md5('org')::uuid,'design','ready','Original',md5('designer')::uuid);
insert into private.design_assignment_sources values(md5('Joined')::uuid,'project_task',md5('cal')::uuid,md5('creative')::uuid);
update private.project_work_briefs set detail='{"needs_design":true}',approved_version=null where source_id=md5('cal')::uuid;
select set_config('fixture.uid',md5('designer')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; task uuid:=md5('creative')::uuid; path text; v uuid;
begin
 path:=concat_ws('/',p,auth.uid(),'design','project_task',task,repeat('f',64));
 insert into storage.objects values('work-card-files',path,'{"size":300,"mimetype":"image/png"}',auth.uid()::text);
 v:=(public.design_card_workspace(p,'project_task',task,'save',gen_random_uuid(),p_digest=>repeat('f',64),
   p_filename=>'Workshop.png',p_copy=>md5('copy2')::uuid)->>'saved')::uuid;
 perform public.design_card_workspace(p,'project_task',task,'submit',gen_random_uuid(),v,p_reviewer=>md5('reviewer')::uuid,p_copy=>md5('copy2')::uuid);
 perform set_config('fixture.design',v::text,true);
 perform set_config('fixture.path',path,true);
 begin perform public.team_marketing_delivery(p,'project_task',md5('cal')::uuid);raise exception 'Designer granted publishing';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('planner')::uuid::text,true);
set local role anka_design_only;
do $$begin
 if exists(select from storage.objects where name=current_setting('fixture.path')) then raise exception 'Unapproved file exposed';end if;
end;$$;
reset role;
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$begin
 if not private.team_file_read(current_setting('fixture.path')) then raise exception 'Manager cannot preview submitted file';end if;
end;$$;
select public.project_role_work(md5('Joined')::uuid,'review','project_task',md5('cal')::uuid,gen_random_uuid(),md5('copy2')::uuid,
 jsonb_build_object('design_version',current_setting('fixture.design')));
set local role authenticated;
do $$declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; state jsonb; args jsonb; r jsonb;
begin
 state:=public.team_marketing_delivery(p,'project_task',c);
 if state#>>'{package,file,path}' is distinct from current_setting('fixture.path') or state::text like '%test-cipher%' then raise exception 'Wrong shared package: %',state; end if;
 args:=jsonb_build_object('day',current_date+2,'time','12:00','zone','UTC','copy',md5('copy2')::uuid,'request',gen_random_uuid(),
   'design',current_setting('fixture.design'),'page_id','12','revision',0,'delegated',false);
 begin perform public.team_marketing_delivery(p,'project_task',c,'authorize',args-'design');raise exception 'Text-only bypass';exception when serialization_failure then null;end;
 r:=public.team_marketing_delivery(p,'project_task',c,'authorize',args);
 if r<>public.team_marketing_delivery(p,'project_task',c,'authorize',args) then raise exception 'Retry created another schedule';end if;
 perform set_config('fixture.receipt',r::text,true);
 perform set_config('fixture.plan',args::text,true);
end;$$;
reset role;
select set_config('fixture.uid',md5('planner')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid;c uuid:=md5('cal')::uuid;
begin
 perform set_config('request.path','/rpc/team_marketing_delivery',true);
 perform public.hybrid_oauth_api_guard();
 if not exists(select from storage.objects where name=current_setting('fixture.path')) then raise exception 'Approved file unavailable to marketer';end if;
 if exists(select from storage.objects where name<>current_setting('fixture.path')) then raise exception 'Unrelated media exposed';end if;
 begin perform public.team_marketing_delivery(p,'project_task',c,'authorize',current_setting('fixture.plan')::jsonb);raise exception 'Marketer self-approved';exception when insufficient_privilege then null;end;
 begin perform public.team_marketing_delivery(p,'project_task',c,'begin',current_setting('fixture.receipt')::jsonb);raise exception 'Delegation bypass';exception when insufficient_privilege then null;end;
 begin perform public.team_marketing_delivery(md5('Future')::uuid,'project_task',c);raise exception 'Cross-project leak';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
select set_config('fixture.receipt',public.team_marketing_delivery(md5('Joined')::uuid,'project_task',md5('cal')::uuid,'authorize',
 current_setting('fixture.plan')::jsonb||jsonb_build_object('request',gen_random_uuid(),'revision',1,'delegated',true))::text,true);
select set_config('fixture.uid',md5('planner')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid;c uuid:=md5('cal')::uuid;r jsonb:=current_setting('fixture.receipt')::jsonb;claim jsonb;
begin
 claim:=public.team_marketing_delivery(p,'project_task',c,'begin',r);
 if claim->>'state' is distinct from 'reserved' or public.team_marketing_delivery(p,'project_task',c,'begin',r)->>'state' is distinct from 'sending' then raise exception 'Double dispatch';end if;
 perform set_config('fixture.claim',claim->>'claim',true);
end;$$;
reset role;
select set_config('fixture.role','service_role',true);
do $$declare p uuid:=md5('Joined')::uuid;c uuid:=md5('cal')::uuid;r uuid:=(current_setting('fixture.receipt')::jsonb->>'id')::uuid;
 org uuid:=md5('org')::uuid; actor uuid:=md5('planner')::uuid;claim uuid:=current_setting('fixture.claim')::uuid;ctx jsonb;
begin
 ctx:=public.team_facebook_context(org,p,'project_task',c,r,actor,claim);
 if ctx#>>'{image,checksum}' is distinct from repeat('f',64) or ctx->>'caption' is distinct from 'Post this' then raise exception 'Dispatch asset mismatch';end if;
 begin update public.tasks set due_date=current_date+3 where id=c;raise exception 'Calendar moved under claim';exception when invalid_parameter_value then null;end;
 update private.project_work_briefs set approved_version=null where source_id=c;
 begin perform public.team_facebook_context(org,p,'project_task',c,r,actor,claim);raise exception 'Revoked approval dispatched';exception when insufficient_privilege then null;end;
 update private.project_work_briefs set approved_version=version_id where source_id=c;
 delete from private.project_work_roles where user_id=actor;
 begin perform public.team_facebook_context(org,p,'project_task',c,r,actor,claim);raise exception 'Revoked marketer dispatched';exception when insufficient_privilege then null;end;
 update private.marketing_destination_deliveries set state='scheduled' where id=r;
 begin update public.tasks set due_date=current_date+3 where id=c;raise exception 'Scheduled delivery moved';exception when invalid_parameter_value then null;end;
end;$$;
select set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$begin
 if exists(select from storage.objects where name=current_setting('fixture.path')) then raise exception 'Revoked file remained available';end if;
end;$$;
reset role;

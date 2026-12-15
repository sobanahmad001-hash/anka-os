-- Isolated three-actor flow on the shared team release fixture.
-- CHECKS
delete from private.design_assignment_sources where source_kind='page';
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
insert into public.project_manager_bindings(organization_id,user_id,project_id)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
insert into public.profiles(id,full_name) values(md5('mm_manager')::uuid,'Marketing manager');
select set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$
declare
 org uuid:=md5('org')::uuid; project uuid:=md5('Joined')::uuid; page uuid:=md5('page')::uuid;
 manager uuid:=md5('mm_manager')::uuid; designer uuid:=md5('designer')::uuid;
 writer uuid:=md5('both')::uuid; v1 uuid:=md5('brief1')::uuid; v2 uuid:=gen_random_uuid();
 task uuid; design1 uuid; design2 uuid; req uuid; r jsonb;
 desktop text:='https://www.figma.com/design/Example?node-id=36-822';
 mobile text:='https://www.figma.com/design/Example?node-id=36-1100';
begin
 perform set_config('fixture.uid',designer::text,true);
 if public.project_role_work(project,'design_briefs')<>'[]'::jsonb then raise exception 'Unassigned brief leaked';end if;
 perform set_config('fixture.uid',writer::text,true);
 begin perform public.project_role_work(project,'review','page',page,gen_random_uuid(),v1);
   raise exception 'Writer approved';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',manager::text,true);
 begin perform public.project_role_work(project,'changes_copy','page',page,gen_random_uuid(),v1,'{"reason":" "}');
   raise exception 'Empty changes accepted';exception when raise_exception then if sqlerrm not like 'Give a change reason%' then raise;end if;end;
 perform public.project_role_work(project,'changes_copy','page',page,gen_random_uuid(),v1,'{"reason":"Shorten heading"}');
 perform set_config('fixture.uid',writer::text,true);
 if public.project_role_work(project,'read','page',page)->>'change_reason' is distinct from 'Shorten heading' then raise exception 'Reason missing';end if;
 perform public.project_role_work(project,'submit','page',page,v2,v1,'{"copy":"Headline","needs_design":true,"instructions":"Build both frames"}');
 perform set_config('fixture.uid',manager::text,true);
 if public.project_role_work(project,'read','page',page)->>'task' is not null then raise exception 'Writer assigned a designer';end if;
 req:=gen_random_uuid();
 r:=public.project_role_work(project,'assign','page',page,req,v2,jsonb_build_object('designer',designer));
 if r is distinct from public.project_role_work(project,'assign','page',page,req,v2,jsonb_build_object('designer',designer))
   then raise exception 'Assignment retry changed receipt';end if;
 r:=public.project_role_work(project,'read','page',page);
 task:=(r->>'task')::uuid;
 if task is null or (r->>'designer')::uuid is distinct from designer then raise exception 'Assignment missing %',r;end if;
 begin perform public.project_role_work(project,'approve_copy','page',page,gen_random_uuid(),v1);
   raise exception 'Stale copy accepted';exception when serialization_failure then null;end;
 perform public.project_role_work(project,'approve_copy','page',page,gen_random_uuid(),v2);
 perform set_config('fixture.uid',designer::text,true);
 if public.design_card_workspace(project,'project_task',task)#>>'{brief,version}' is distinct from v2::text then raise exception 'Brief mismatched';end if;
 begin perform public.design_card_workspace(project,'project_task',task,'save',gen_random_uuid(),p_desktop=>desktop,p_mobile=>mobile,p_copy=>v1);
   raise exception 'Stale copy linked';exception when serialization_failure then null;end;
 design1:=(public.design_card_workspace(project,'project_task',task,'save',gen_random_uuid(),p_desktop=>desktop,p_mobile=>mobile,p_copy=>v2)->>'saved')::uuid;
 perform public.design_card_workspace(project,'project_task',task,'submit',gen_random_uuid(),design1,p_reviewer=>manager,p_copy=>v2);
 perform set_config('fixture.uid',manager::text,true);
 req:=gen_random_uuid();
 perform public.project_role_work(project,'changes_design','page',page,req,v2,jsonb_build_object('design_version',design1,'reason','Use wider frame'));
 perform public.project_role_work(project,'changes_design','page',page,req,v2,jsonb_build_object('design_version',design1,'reason','Use wider frame'));
 perform set_config('fixture.uid',designer::text,true);
 if public.design_card_workspace(project,'project_task',task)#>>'{brief,reason}' is distinct from 'Use wider frame' then raise exception 'Design changes missing';end if;
 design2:=(public.design_card_workspace(project,'project_task',task,'save',gen_random_uuid(),design1,p_desktop=>desktop,p_mobile=>mobile,p_note=>'Wider frame',p_copy=>v2)->>'saved')::uuid;
 perform public.design_card_workspace(project,'project_task',task,'submit',gen_random_uuid(),design2,p_reviewer=>manager,p_copy=>v2);
 perform set_config('fixture.uid',manager::text,true);
 begin perform public.project_role_work(project,'review','page',page,gen_random_uuid(),v2,jsonb_build_object('design_version',design1));
   raise exception 'Stale design approved';exception when serialization_failure then null;end;
 req:=gen_random_uuid();
 perform public.project_role_work(project,'review','page',page,req,v2,jsonb_build_object('design_version',design2));
 perform public.project_role_work(project,'review','page',page,req,v2,jsonb_build_object('design_version',design2));
 r:=public.project_role_work(project,'read','page',page);
 if r->>'approved' is distinct from v2::text or r#>>'{design,id}' is distinct from design2::text
   or r->>'receipt' is null then raise exception 'Approval mismatch %',r;end if;
end;$$;
reset role;
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$declare page uuid:=md5('page')::uuid; project uuid:=md5('Joined')::uuid; v uuid; r jsonb;
begin
 select version_id into strict v from private.project_work_briefs where project_id=project and source_id=page;
 r:=public.website_page_content_state(md5('org')::uuid,project,page,v);
 if r#>>'{selected_approval,version_id}' is distinct from v::text or r->>'team_copy_version_id' is distinct from v::text
 or (select count(*) from private.team_review_events where project_id=project and source_id=page)<>5
 then raise exception 'Downstream approval missing or duplicate reviews %',r;end if;
end;$$;

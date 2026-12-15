-- Cross-suite check. Start without any team grants or linked work on the new project.
-- The small website fixture returns the same page UUID in both projects, deliberately.
update auth.users set email='designer@example.test' where id=md5('designer')::uuid;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$
declare
  p uuid; page uuid:=md5('page')::uuid; writer uuid:=md5('both')::uuid; designer uuid:=md5('designer')::uuid;
  manager uuid:=auth.uid(); copy uuid:=gen_random_uuid(); task uuid; id uuid:=gen_random_uuid(); state jsonb;
  endpoint text;
begin
  foreach endpoint in array array['my_project_design_queues','design_card_workspace','my_project_work_roles',
      'project_role_work','marketing_manager_projects','project_work_members','my_team_queue','set_team_work_plan',
      'team_work_collaboration','team_work_unread','team_marketing_delivery'] loop
    perform set_config('request.path','/rpc/'||endpoint,true);
    perform public.hybrid_oauth_api_guard();
    if not exists(select from pg_proc f where f.pronamespace='public'::regnamespace and f.proname=endpoint
        and has_function_privilege(current_user,f.oid,'execute') and not has_function_privilege('anon',f.oid,'execute'))
    then raise exception 'Missing scoped RPC grant for %',endpoint; end if;
  end loop;
  foreach endpoint in array array['marketing_manager_access','team_facebook_context','create_draft_project',
      'approve_website_page_content','review_governed_deliverable_version','start_context_chat_human_message'] loop
    perform set_config('request.path','/rpc/'||endpoint,true);
    begin
      perform public.hybrid_oauth_api_guard();
      raise exception 'Guard exposed %',endpoint;
    exception when insufficient_privilege then null; end;
  end loop;
  if not has_function_privilege('service_role','public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid)','execute')
    or has_function_privilege(current_user,'public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid)','execute')
  then raise exception 'Delivery secret context grant incorrect'; end if;
  perform set_config('request.path','/rpc/marketing_manager_projects',true);
  p:=(public.marketing_manager_projects('create',gen_random_uuid(),null,'{"name":"Second site"}')->>'project_id')::uuid;
  perform public.marketing_manager_projects('activate',gen_random_uuid(),p);
  perform public.project_work_members(p,'both@example.test',array['content','marketing']);
  perform public.project_work_members(p,'designer@example.test',array['design']);
  perform public.set_team_work_plan(p,'page',page,writer,current_date+1,'high',0);

  perform set_config('fixture.uid',writer::text,true);
  if public.project_role_work(p,'read','page',page)->>'version' is not null then raise exception 'Wrong project copy'; end if;
  perform public.project_role_work(p,'submit','page',page,copy,null,
    '{"copy":"Second website","instructions":"Create two layouts","needs_design":true}');
  if public.project_role_work(p,'read','page',page)->>'task' is not null then raise exception 'Writer assigned design'; end if;
  perform set_config('fixture.uid',manager::text,true);
  perform public.project_role_work(p,'assign','page',page,gen_random_uuid(),copy,jsonb_build_object('designer',designer));
  perform set_config('fixture.uid',writer::text,true);
  task:=(public.project_role_work(p,'read','page',page)->>'task')::uuid;
  if task is null then raise exception 'Missing assignment'; end if;
  perform public.team_work_collaboration(p,'page',page,'post',jsonb_build_object(
    'id',id,'body','Ready for review','mention',designer));

  perform set_config('fixture.uid',manager::text,true);
  perform public.project_role_work(p,'approve_copy','page',page,gen_random_uuid(),copy);
  perform set_config('fixture.uid',designer::text,true);
  state:=public.design_card_workspace(p,'project_task',task);
  if state#>>'{brief,version}' is distinct from copy::text or state#>>'{brief,approved}' is distinct from 'true'
     or public.team_work_collaboration(p,'design_assignment',task)#>>'{thread,0,id}' is distinct from id::text
  then raise exception 'New project handoff lost copy, approval or discussion'; end if;
  if public.team_work_collaboration(md5('Joined')::uuid,'page',page)->'thread' <> '[]'::jsonb
    then raise exception 'Discussion crossed projects'; end if;

  perform set_config('fixture.uid',manager::text,true);
  perform public.project_work_members(p,'designer@example.test',array[]::text[]);
  perform set_config('fixture.uid',designer::text,true);
  begin perform public.design_card_workspace(p,'project_task',task);
    raise exception 'Assignment stayed open after revocation';exception when insufficient_privilege then null;end;
  begin perform public.team_work_collaboration(p,'design_assignment',task);
    raise exception 'Chat stayed open after revocation';exception when insufficient_privilege then null;end;
  if not exists(select from public.my_project_work_roles() where project_id=md5('Joined')::uuid)
    then raise exception 'Other project grant lost'; end if;
end;$$;
reset role;

do $$begin
  if not exists(select from private.n1c_assignment_history where actor_id=md5('mm_manager')::uuid
    and assignee_id=md5('designer')::uuid and record_kind='project_task')
    then raise exception 'Manager assignment did not produce an audit record';end if;
end;$$;

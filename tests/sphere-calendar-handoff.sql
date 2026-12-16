-- Disposable fixtures exercise the same social brief across three roles.
insert into sales_private.invitations values(md5('org')::uuid,md5('mm_manager')::uuid,'manager');
update auth.users set raw_app_meta_data='{"workspace_scope":"sales","sphere_sales_switch":true}' where id=md5('mm_manager')::uuid;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$
declare p uuid:=md5('Joined')::uuid; o uuid:=md5('org')::uuid; s uuid:=gen_random_uuid();
 k text:='engagement_work_item'; manager uuid:=md5('mm_manager')::uuid; designer uuid:=md5('designer')::uuid;
 v1 uuid:=gen_random_uuid(); v2 uuid:=gen_random_uuid(); task uuid; design uuid;
begin
 perform public.marketing_manager_access(o,'mm_manager@example.test',true);
 insert into public.project_manager_bindings(organization_id,user_id,project_id) values(o,manager,p);
 insert into public.work_items(id,project_id,organization_id,department_id,title,status,assignee_id,due_date)
 values(s,p,o,'marketing','December feed post','not_started',null,current_date+3);
 insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel)
 values(o,p,md5('eng')::uuid,k,s,'social-handoff','social');
 perform public.project_role_work(p,'save',k,s,v1,null,'{"copy":"Feed post","needs_design":true}');
 update public.work_items set assignee_id=manager where id=s;
 perform public.project_role_work(p,'submit',k,s,v2,v1,'{"copy":"Feed post","needs_design":true,"instructions":"Portrait feed image"}');
 perform public.project_role_work(p,'assign',k,s,gen_random_uuid(),v2,jsonb_build_object('designer',designer));
 task:=(public.project_role_work(p,'read',k,s)->>'task')::uuid;
 if task is null or private.sphere_next_owner(p,k,s) is distinct from designer
    or not exists(select from jsonb_array_elements(public.project_role_work(p,'list')) a
      where a->>'kind'=k and a->>'id'=s::text and a->>'status'='In design')
    then raise exception 'Missing owner or design progress'; end if;
 perform set_config('fixture.uid',designer::text,true);
 perform set_config('fixture.role','anka_design_only',true);
 if not exists(select from jsonb_array_elements(public.project_role_work(p,'design_briefs')) a where a->>'task'=task::text
  and a#>>'{detail,instructions}'='Portrait feed image') then raise exception 'Designer cannot open exact brief';end if;
 design:=(public.design_card_workspace(p,'project_task',task,'save',gen_random_uuid(),p_copy=>v2,
    p_figma=>'https://www.figma.com/design/Example?node-id=36-1100')->>'saved')::uuid;
 perform public.design_card_workspace(p,'project_task',task,'submit',gen_random_uuid(),design,p_reviewer=>manager,p_copy=>v2);
 perform set_config('fixture.uid',manager::text,true);
 perform set_config('fixture.role','anka_sales_only',true);
 perform public.sphere_manager_workspace('design');
 perform set_config('fixture.role','anka_design_only',true);
 if private.sphere_next_owner(p,k,s) is distinct from manager then raise exception 'Expected manager review';end if;
 perform public.project_role_work(p,'review',k,s,gen_random_uuid(),v2,jsonb_build_object('design_version',design));
 if not exists(select from private.project_work_briefs where project_id=p and source_id=s and approved_version=v2 and approved_design_version=design)
   or private.sphere_execution_state(p,k,s)='verified' then raise exception 'Unexpected release state';end if;
end;$$;

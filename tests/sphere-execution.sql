-- Exercise only against the disposable team-release fixtures.
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_manager')::uuid;
insert into public.project_manager_bindings(organization_id,user_id,project_id)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; w uuid:=md5('both')::uuid; m uuid:=md5('mm_manager')::uuid;
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); q jsonb; v uuid:=gen_random_uuid();
begin
 insert into private.sphere_plan_receipts(request_id,project_id,actor,input,result) values(r,p,m,'{}','{}');
 insert into public.tasks(id,project_id,organization_id,title,status,assigned_to,department_id)
 select x,p,md5('org')::uuid,'Task '||x,'ready',w,'content' from unnest(array[a,b]) x;
 insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,brief,needs_design,review_owner,depends_kind,depends_id)
 values(p,'project_task',a,'task',r,1,gen_random_uuid(),'First task',false,m,null,null),
       (p,'project_task',b,'task',r,2,gen_random_uuid(),'Second task',false,m,'project_task',a);
 perform public.set_team_work_plan(p,'project_task',a,w,current_date,'normal',0);
 perform public.set_team_work_plan(p,'project_task',b,w,current_date,'normal',0);
 q:=public.my_team_queue();
 if not exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'id'=b::text and c#>>'{dependency,id}'=a::text)
  or not exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'item_type'='legacy')
  or exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'department'='sales')
  then raise exception 'Reconciliation or dependencies missing %',q; end if;
 perform set_config('fixture.uid',w::text,true);
 if exists(select from jsonb_array_elements(public.my_team_queue()#>'{0,cards}') c where c->>'item_type' in ('legacy','inventory'))
  then raise exception 'Manager reconciliation exposed'; end if;
 if public.project_role_work(p,'read','project_task',a)#>>'{detail,instructions}'<>'First task' then raise exception 'Brief missing'; end if;
 begin perform public.project_role_work(p,'save','project_task',b,gen_random_uuid(),null,'{"copy":"Test","needs_design":false}');
  raise exception 'Dependency bypass';exception when insufficient_privilege then null;end;
 perform public.project_role_work(p,'submit','project_task',a,v,null,'{"copy":"Accepted artifact","needs_design":false}');
 if private.sphere_next_owner(p,'project_task',a) is distinct from m or not private.sphere_dependency_blocked(p,'project_task',b)
   then raise exception 'Submission bypassed review'; end if;
 begin perform public.project_role_work(p,'review','project_task',a,gen_random_uuid(),v);
   raise exception 'Writer approved their own contribution';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',m::text,true);
 perform public.project_role_work(p,'review','project_task',a,gen_random_uuid(),v);
 if private.sphere_next_owner(p,'project_task',b) is distinct from w or private.sphere_dependency_blocked(p,'project_task',b)
   or not exists(select from public.tasks where id=a and status='done') then raise exception 'Ordinary completion lost'; end if;
 perform public.set_team_work_plan(p,'project_task',b,null,current_date,'normal',1);
 perform set_config('fixture.uid',w::text,true);
 if (public.project_role_work(p,'read','project_task',b)->>'editable')::boolean then raise exception 'Unassigned writer'; end if;
 begin perform public.project_role_work(p,'submit','project_task',b,gen_random_uuid(),null,'{"copy":"Test","needs_design":false}');
  raise exception 'Unassigned write';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',m::text,true);
 v:=gen_random_uuid();
 perform public.project_role_work(p,'submit','project_task',b,v,null,'{"copy":"Manager contribution","needs_design":false}');
 if to_regprocedure('private.sphere_copy_manager(uuid,uuid)') is null then
   -- The historical release fixture also runs without the later manager migration.
   if private.sphere_next_owner(p,'project_task',b) is not null then raise exception 'Unexpected legacy routing';end if;
   begin perform public.project_role_work(p,'review','project_task',b,gen_random_uuid(),v);
     raise exception 'Legacy manager approved own contribution';exception when insufficient_privilege then null;end;
 elsif private.sphere_next_owner(p,'project_task',b) is distinct from m then
   raise exception 'Missing manager review';
 end if;
 update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_staff')::uuid;
 insert into private.marketing_manager_grants(organization_id,user_id,granted_by) values(md5('org')::uuid,md5('mm_staff')::uuid,md5('mm_owner')::uuid);
 insert into public.project_manager_bindings(organization_id,user_id,project_id) values(md5('org')::uuid,md5('mm_staff')::uuid,p);
 if private.sphere_next_owner(p,'project_task',b) is distinct from md5('mm_staff')::uuid then raise exception 'No independent reviewer';end if;
 perform set_config('fixture.uid',md5('mm_staff')::uuid::text,true);
 perform public.project_role_work(p,'review','project_task',b,gen_random_uuid(),v);
end;$$;

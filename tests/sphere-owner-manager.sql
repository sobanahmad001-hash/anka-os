-- Test only. A dual manager is never an organization administrator.
insert into sales_private.invitations values(md5('org')::uuid,md5('mm_manager')::uuid,'manager');
update auth.users set raw_app_meta_data='{"workspace_scope":"sales","sphere_sales_switch":true}' where id=md5('mm_manager')::uuid;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
do $$
declare o uuid:=md5('org')::uuid; p uuid; own uuid:=md5('mm_owner')::uuid; d jsonb;
begin
 d:=public.create_draft_project(o,gen_random_uuid(),'Owner led','Pilot','internal',null,null,own,null,null,'','');
 p:=(d->>'project_id')::uuid;
 if d->>'manager_binding_id' is null or public.activate_draft_project(o,p,gen_random_uuid())->>'status' is distinct from 'active' then raise exception 'Owner self management failed';end if;
 perform public.marketing_manager_access(o,'mm_manager@example.test',true);
end;$$;
reset role;
insert into public.project_manager_bindings(organization_id,user_id,project_id) values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_sales_only',true);
set local role anka_sales_only;
do $$begin
 if has_function_privilege(current_user,'public.my_team_queue()','execute') then raise exception 'Crossed roles';end if;
 perform public.sphere_manager_workspace('design');
end;$$;
reset role;
select set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$begin
 perform set_config('request.path','/rpc/sphere_manager_workspace',true);
 perform public.hybrid_oauth_api_guard();
 if not exists(select from jsonb_array_elements(public.my_team_queue()) r where r->>'project_id'=md5('Joined')::uuid::text and r->'lanes' ? 'manager') then raise exception 'Missing manager project';end if;
 perform public.sphere_manager_workspace('sales');
 perform set_config('request.path','/rpc/my_team_queue',true);
 begin perform public.hybrid_oauth_api_guard();raise exception 'Stale team role';exception when insufficient_privilege then null;end;
end;$$;
reset role;
insert into public.work_items(id,project_id,organization_id,department_id,title,status,assignee_id,due_date)
values(md5('homepost')::uuid,md5('Joined')::uuid,md5('org')::uuid,'marketing','Calendar handoff test','not_started',null,'2026-12-14');
insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel)
values(md5('org')::uuid,md5('Joined')::uuid,md5('eng')::uuid,'engagement_work_item',md5('homepost')::uuid,'homepost','social');
do $$begin
 if not exists(select from private.active_team_managers where user_id=md5('mm_manager')::uuid) then raise exception 'Switch lost manager';end if;
 if not exists(select from sales_private.invitations where access_level='manager') then raise exception 'Lost Sales';end if;
 perform set_config('fixture.role','authenticated',true);
 perform set_config('fixture.uid',md5('mm_owner')::uuid::text,true);
 update public.work_items set assignee_id=md5('mm_manager')::uuid where id=md5('homepost')::uuid;
 if private.sphere_next_owner(md5('Joined')::uuid,'engagement_work_item',md5('homepost')::uuid) is distinct from md5('mm_manager')::uuid then raise exception 'Wrong manager';end if;
 update public.work_items set assignee_id=null where id=md5('homepost')::uuid;
 perform public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',false);
 perform set_config('fixture.role','anka_sales_only',true);
 perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
 begin perform public.sphere_manager_workspace('design');raise exception 'Revoked';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',md5('mm_staff')::uuid::text,true);
 begin perform public.sphere_manager_workspace('design');raise exception 'Unauthorized';exception when insufficient_privilege then null;end;
end;$$;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$
declare j jsonb; id1 uuid:=md5('homepost')::uuid;
begin
 j:=public.sphere_project_journey(md5('org')::uuid,md5('Joined')::uuid);
 if not exists(select from jsonb_array_elements(j->'calendar') a where a->>'key'='engagement_work_item:'||id1 and a->>'assigned'='false') then raise exception 'Missing calendar';end if;
 begin
 update public.work_items set assignee_id=md5('designer')::uuid where id=id1;
 raise exception 'Wrong recipient';
 exception when invalid_parameter_value then null;end;
 update public.work_items set assignee_id=md5('both')::uuid where id=id1;
 perform set_config('fixture.uid',md5('both')::uuid::text,true);
 perform set_config('fixture.role','anka_design_only',true);
 if not exists(select from jsonb_array_elements(public.my_team_queue()) r,jsonb_array_elements(r->'cards') c
 where c->>'id'=id1::text and c->>'assignee'=md5('both')::uuid::text) then raise exception 'Missing writer assignment';end if;
 begin perform public.sphere_project_journey(md5('org')::uuid,md5('Joined')::uuid);raise exception 'Owner access leaked';exception when insufficient_privilege then null;end;
end;$$;

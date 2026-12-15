-- PSQL=psql node tests/team-release.mjs marketing-manager
-- CHECKS
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
do $$begin
 begin perform public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
   raise exception 'Non-owner promoted a manager';exception when insufficient_privilege then null;end;
 perform public.project_work_members(md5('Joined')::uuid);
end;$$;
reset role;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true);
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
set local role authenticated;
do $$begin
 begin perform public.hybrid_oauth_api_guard();raise exception 'Stale ordinary token allowed';exception when insufficient_privilege then null;end;
end;$$;
reset role;
insert into public.agency_clients values(md5('agency')::uuid,md5('org')::uuid,'Client',md5('client')::uuid);
insert into public.brands values(md5('brand')::uuid,md5('org')::uuid,md5('agency')::uuid,'Brand','active');
select set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid; r uuid:=gen_random_uuid(); a jsonb:= '{"name":"Homepage"}'; b jsonb;
begin
 perform set_config('request.path','/rpc/marketing_manager_projects',true);
 perform public.hybrid_oauth_api_guard();
 if has_function_privilege(current_user,'public.marketing_manager_access(uuid,text,boolean)','execute')
  or has_table_privilege(current_user,'public.projects','insert') then raise exception 'Unexpected administration rights';end if;
 if public.marketing_manager_projects()->'projects'<>'[]'::jsonb then raise exception 'Unexpected bound projects';end if;
 begin perform public.marketing_manager_projects('create',gen_random_uuid(),null,
   jsonb_build_object('name','Wrong brand','type','project','client_id',md5('client')::uuid,'brand_id',gen_random_uuid()));
   raise exception 'Wrong brand accepted';exception when insufficient_privilege then null;end;
 b:=public.marketing_manager_projects('create',r,null,a);
 p:=(b->>'project_id')::uuid;
 perform set_config('fixture.mm_project',p::text,true);
 if p is null or b->>'manager_binding_id' is null or b->>'status'<>'planning' or
  not exists(select from public.my_project_work_roles() where project_id=p and lanes=array['content','manager','marketing']) then
  raise exception 'Missing manager binding or inherited lane';end if;
 if public.marketing_manager_projects('create',r,null,a)->>'project_id' is distinct from p::text then raise exception 'Duplicate project';end if;
 begin perform public.marketing_manager_projects('create',r,null,'{"name":"Changed"}');
   raise exception 'Changed retry accepted';exception when unique_violation then null;end;
 if public.marketing_manager_projects('activate',gen_random_uuid(),p)->>'status' is distinct from 'active' then raise exception 'Activation failed';end if;
 begin perform public.marketing_manager_projects('activate',gen_random_uuid(),md5('Future')::uuid);
   raise exception 'Activated another manager project';exception when insufficient_privilege then null;end;
 begin perform public.project_work_members(md5('Joined')::uuid);raise exception 'Read an unrelated roster';exception when insufficient_privilege then null;end;
 begin perform public.project_work_members(p,'mm_staff@example.test',array['content']);
   raise exception 'Manager provisioned new login';exception when insufficient_privilege then null;end;
 perform public.project_work_members(p,'both@example.test',array['content','marketing']);
 if jsonb_array_length(public.project_work_members(p))<>1 then raise exception 'Contributor access was not applied';end if;
 b:=public.marketing_manager_projects('create',gen_random_uuid(),null,
   jsonb_build_object('name','Client site','type','project','client_id',md5('client')::uuid,'brand_id',md5('brand')::uuid));
 if b->>'engagement_id' is null then raise exception 'Missing client engagement';end if;
 perform public.marketing_manager_projects('activate',gen_random_uuid(),(b->>'project_id')::uuid);
end;$$;
reset role;
do $$declare p uuid:=current_setting('fixture.mm_project')::uuid; actor uuid:=md5('mm_manager')::uuid;
 org uuid:=md5('org')::uuid; designer uuid:=md5('designer')::uuid;
begin
 if not private.team_manager_allowed(org,p,actor) or
   not private.p7_eligible_reviewer(org,p,'design',designer,designer,actor) or
   private.p7_eligible_reviewer(org,p,'design',actor,designer,actor) or
   private.p7_eligible_reviewer(org,p,'development',designer,designer,actor) or
   private.p7_eligible_reviewer(org,md5('Joined')::uuid,'design',designer,designer,actor) then
  raise exception 'Incorrect manager review eligibility';end if;
end;$$;
-- Existing projects use the original PM assignment table. Revoking just one
-- assignment must immediately remove manager access to that project only.
insert into public.project_manager_bindings(organization_id,project_id,user_id,source)
 values(md5('org')::uuid,md5('Joined')::uuid,md5('mm_manager')::uuid,'explicit');
set local role anka_design_only;
do $$begin
 if not exists(select from public.my_project_work_roles() where project_id=md5('Joined')::uuid and 'manager'=any(lanes))
  then raise exception 'Existing project missing';end if;
 perform public.project_work_members(md5('Joined')::uuid);
end;$$;
reset role;
update public.project_manager_bindings set status='revoked'
 where user_id=md5('mm_manager')::uuid and project_id=md5('Joined')::uuid;
set local role anka_design_only;
do $$begin
 if exists(select from public.my_project_work_roles() where project_id=md5('Joined')::uuid)
  then raise exception 'Revoked project remained';end if;
 begin perform public.project_work_members(md5('Joined')::uuid);
   raise exception 'Removed manager read project roster'; exception when insufficient_privilege then null;end;
 perform public.project_work_members(current_setting('fixture.mm_project')::uuid);
end;$$;
reset role;
select set_config('fixture.uid',md5('both')::uuid::text,true);
set local role anka_design_only;
do $$begin
 begin perform public.marketing_manager_projects('create',gen_random_uuid(),null,'{"name":"No grant"}');
   raise exception 'Unprivileged contributor created project';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',false);
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=current_setting('fixture.mm_project')::uuid;
begin
 if exists(select from public.my_project_work_roles()) then raise exception 'Revoked manager retained projects';end if;
 begin perform public.project_work_members(p);raise exception 'Revoked manager read roster';exception when insufficient_privilege then null;end;
 begin perform public.marketing_manager_projects();raise exception 'Revoked manager listed projects';exception when insufficient_privilege then null;end;
end;$$;
reset role;

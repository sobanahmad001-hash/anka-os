-- Disposable restricted-role fixture. No connections are made to a real receiver.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
insert into private.website_publication_targets(id,organization_id,project_id,engagement_id,connection_id,connection_revision,base_url,version_number)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('eng')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1);
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.sphere_publishing_access(md5('Joined')::uuid,'grant',md5('mm_manager')::uuid,'wordpress',md5('target')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('page')::uuid; t uuid:=md5('target')::uuid;
 actor uuid:=auth.uid(); o uuid:=md5('org')::uuid; e uuid:=md5('eng')::uuid;
begin
 if has_function_privilege('anka_design_only','public.sphere_website_manager_command(uuid,uuid,uuid,uuid,text,text,jsonb)','execute') or
    has_function_privilege('authenticated','public.sphere_website_manager_command(uuid,uuid,uuid,uuid,text,text,jsonb)','execute')
    then raise exception 'Transport directly exposed';end if;
 perform set_config('anka.sphere_wordpress_target',t::text,true);
 perform set_config('anka.sphere_wordpress_actor',actor::text,true);
 if private.sphere_bound_transport(o,p,e,actor) then raise exception 'Direct user transport';end if;
 perform set_config('fixture.role','service_role',true);
 if not private.sphere_bound_transport(o,p,e,actor) or private.sphere_bound_transport(o,p,c,actor)
   or private.sphere_bound_transport(o,p,e,md5('planner')::uuid)
   or private.sphere_bound_transport(o,c,e,actor) or private.sphere_bound_transport(c,p,e,actor) then raise exception 'Incorrect site boundary';end if;
 begin perform public.sphere_website_manager_command(p,c,t,actor,'stale','get_website_publication_target');
  raise exception 'Stale page accepted';exception when insufficient_privilege then null;end;
 update private.sphere_publishers set revoked_at=clock_timestamp(),revoked_by=md5('mm_owner')::uuid where manager_id=actor;
 if private.sphere_bound_transport(o,p,e,actor) then raise exception 'Revoked grant still allowed';end if;
end;$$;

-- No real account or external transport. Prove exact target and account revocation.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into private.marketing_facebook_publish_accounts values(md5('org')::uuid,md5('Joined')::uuid,'12','Pilot','cipher','iv');
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$
declare p uuid:=md5('Joined')::uuid; m uuid:=md5('mm_manager')::uuid; t uuid:=md5('12')::uuid; g uuid;
begin
 if public.sphere_can_publish(p,'facebook',t) then raise exception 'Implicit owner access';end if;
 begin perform public.sphere_publishing_access(p,'grant',m,'facebook',gen_random_uuid());raise exception 'Invalid Page';exception when insufficient_privilege then null;end;
 g:=(public.sphere_publishing_access(p,'grant',m,'facebook',t)#>>'{grants,0,id}')::uuid;
 perform set_config('fixture.uid',m::text,true);perform set_config('fixture.role','anka_design_only',true);
 if public.sphere_can_publish(p,'facebook',t) is not true or public.sphere_can_publish(p,'wordpress',t)
   or public.sphere_can_publish(p,'facebook',md5('14')::uuid) then raise exception 'Grant scope';end if;
 begin perform public.sphere_publishing_access(p,'grant',m,'facebook',t);raise exception 'Self grant';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',md5('planner')::uuid::text,true);
 if public.sphere_can_publish(p,'facebook',t) then raise exception 'Marketer privilege';end if;
 perform set_config('fixture.uid',md5('mm_owner')::uuid::text,true);perform set_config('fixture.role','authenticated',true);
 perform public.sphere_publishing_access(p,'revoke',p_grant=>g);
 if private.sphere_permitted(p,'facebook',t,m) then raise exception 'Revoked grant is active';end if;
 perform public.sphere_publishing_access(p,'grant',m,'facebook',t);
 update private.marketing_facebook_publish_accounts set page_id='15' where project_id=p;
 update private.marketing_facebook_publish_accounts set page_id='12' where project_id=p;
 if private.sphere_permitted(p,'facebook',t,m) then raise exception 'Reconnected stale grant';end if;
end;$$;

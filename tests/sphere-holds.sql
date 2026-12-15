-- Disposable combined team fixture. Never run against production.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
insert into private.website_publication_targets(id,organization_id,project_id,connection_id,connection_revision,base_url,version_number)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1);
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('title',s,'id',md5(s)::uuid,'url','https://pilot.test/'||s,'path','/'||s)
 from unnest(array['page','service2','story','archive']) s
$$;

select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$
declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; t uuid:=md5('target')::uuid; hold_id uuid; original text;
begin
 original:=private.sphere_release_context(p,'page',s)->>'package';
 hold_id:=(public.sphere_site_freeze(p,t,'Testing a hold')#>>'{0,id}')::uuid;
 if hold_id is null or not private.sphere_shared_hold(p,t) or private.sphere_website_state(p,s)<>'hold' then raise exception 'No hold';end if;
 perform public.sphere_site_freeze(p,t,null,hold_id);
 if private.sphere_shared_hold(p,t) or private.sphere_website_state(p,s)='hold' or private.sphere_release_context(p,'page',s)->>'package'=original then raise exception 'Stale reactivation';end if;
 perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
 begin perform public.sphere_site_freeze(p,t,'Invalid');raise exception 'Self authorized';exception when insufficient_privilege then null;end;
end;$$;

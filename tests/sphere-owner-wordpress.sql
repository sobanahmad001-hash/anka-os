-- Ordinary owner with no publisher grant or project-manager binding.
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
update public.engagements set status='active',project_id=md5('Joined')::uuid where id=md5('eng')::uuid;
insert into private.website_publication_targets(id,organization_id,project_id,engagement_id,connection_id,connection_revision,base_url,version_number)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('eng')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1);
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('title','Homepage','id',md5('page')::uuid,'url','https://pilot.test/','path','/')
$$;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $test$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('page')::uuid; t uuid:=md5('target')::uuid; o uuid:=md5('org')::uuid;
 actor uuid:=auth.uid(); other_id uuid:=gen_random_uuid(); q uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
 review_id uuid:=gen_random_uuid(); s jsonb; args jsonb; prev timestamptz;
begin
 if exists(select from private.sphere_publishers where manager_id=actor) or
    exists(select from public.project_manager_bindings where user_id=actor and project_id=p) then raise exception 'Fixture includes delegated rights';end if;
 if public.sphere_can_publish(p,'wordpress',t) is not true
    or public.sphere_can_publish(p,'facebook',t) or public.sphere_can_publish(p,'manual',t) or public.sphere_can_publish(p,'reach',t)
    or public.sphere_can_publish(p,'wordpress',other_id) or public.sphere_can_publish(other_id,'wordpress',t)
    or private.sphere_permitted(p,'wordpress',t,md5('mm_staff')::uuid) then raise exception 'Account or destination scope';end if;
 insert into public.organizations(id,status) values(other_id,'active');
 insert into public.organization_memberships(organization_id,user_id,member_kind,role,status) values(other_id,md5('mm_staff')::uuid,'team','system_owner','active');
 if private.sphere_permitted(p,'wordpress',t,md5('mm_staff')::uuid) then raise exception 'Foreign owner';end if;
 update public.integration_connections set updated_at=clock_timestamp()+interval '1 hour' where id=md5('wp')::uuid;
 if public.sphere_can_publish(p,'wordpress',t) then raise exception 'Stale destination';end if;
 update public.integration_connections set updated_at=now() where id=md5('wp')::uuid;
 update public.engagements set status='paused' where id=md5('eng')::uuid;
 if public.sphere_can_publish(p,'wordpress',t) then raise exception 'Inactive engagement';end if;
 update public.engagements set status='active' where id=md5('eng')::uuid;
 update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=actor;
 if public.sphere_can_publish(p,'wordpress',t) then raise exception 'Restricted account';end if;
 update auth.users set raw_app_meta_data='{}' where id=actor;
 if public.sphere_wordpress_readiness(p,c,t) is distinct from 'business_approval' then raise exception 'Missing business decision';end if;
 update private.project_work_briefs set detail='{"seo_title":"Home","seo_description":"Pilot site","needs_design":false}',
    approved_by=actor,approved_version=version_id,copy_approved_version=version_id,ready=true where project_id=p and source_id=c;
 insert into private.website_paired_page_drafts values(gen_random_uuid(),t,c,42,'/');
 insert into private.website_design_publication_sources(id,organization_id,project_id,page_id,target_id,proof)
 values(md5('source')::uuid,o,p,c,t,'{}');
 insert into private.website_design_publication_qa(id,source_id) values(q,md5('source')::uuid);
 insert into private.website_design_publication_approvals(id,qa_id) values(a,q);
 if public.sphere_wordpress_readiness(p,c,t) is distinct from 'seo' then raise exception 'Missing SEO';end if;
 s:=public.sphere_delivery_evidence(p,'page',c);
 if s->>'manager' is distinct from 'true' or s->>'granted' is distinct from 'true' then raise exception 'Owner cannot act on Work card';end if;
 perform public.sphere_delivery_evidence(p,'page',c,'seo',jsonb_build_object('package',s->>'package','target',t,'request',gen_random_uuid()));
 s:=public.sphere_delivery_evidence(p,'page',c);
 if public.sphere_wordpress_readiness(p,c,t) is distinct from 'qa' then raise exception 'Missing QA';end if;
 args:=jsonb_build_object('request',gen_random_uuid(),'package',s->>'package','target',t,'rendered','Homepage text','note','Checked staging fixture',
    'checks','{"private":true,"fonts":true,"desktop":true,"mobile":true,"forms":true,"links":true,"seo":true,"media":true}'::jsonb,
    'preview',jsonb_build_object('source',md5('source')::uuid,'post',42,'title','Home','description','Pilot site','digest',repeat('a',64),'desktop',1440,'mobile',390,'overflow',false));
 perform public.sphere_delivery_evidence(p,'page',c,'qa',args);
 if public.sphere_wordpress_readiness(p,c,t) is distinct from 'authorization' then raise exception 'Missing release decision';end if;
 perform public.sphere_delivery_evidence(p,'page',c,'authorize',args||jsonb_build_object('qa',args->>'request','request',gen_random_uuid(),'confirmed',true));
 s:=public.sphere_delivery_evidence(p,'page',c);
 if (s#>>'{evidence,authorize,actor}')::uuid is distinct from actor or public.sphere_wordpress_readiness(p,c,t) is distinct from 'release' then raise exception 'Owner authorization missing';end if;
 if private.sphere_next_owner(p,'page',c) is distinct from actor then raise exception 'No eligible owner in release queue';end if;
 insert into private.website_publication_reviews(id,target_id,kind,source_selection,snapshot,created_by,created_at)
 values(review_id,t,'publication','[]',jsonb_build_object('pages',jsonb_build_array(jsonb_build_object('page_id',c,
   'qa',jsonb_build_object('receipt_id',q),'release_approval',jsonb_build_object('id',a)))),actor,clock_timestamp());
 perform set_config('fixture.role','service_role',true);
 if public.sphere_wordpress_dispatch(p,actor,t,review_id) is not true then raise exception 'Approved owner denied'; end if;
 insert into private.sphere_site_freezes(project_id,site,reason,placed_by) values(p,'https://pilot.test','Fixture hold',actor);
 begin perform public.sphere_wordpress_dispatch(p,actor,t,review_id); raise exception 'Hold bypassed'; exception when insufficient_privilege then null;end;
 perform set_config('fixture.role','authenticated',true);
 if public.sphere_wordpress_readiness(p,c,t) is distinct from 'hold' then raise exception 'Hold not reported';end if;
 update public.organization_memberships set status='suspended' where user_id=actor and organization_id=o;
 if public.sphere_can_publish(p,'wordpress',t) then raise exception 'Suspended owner';end if;
 select updated_at into strict prev from public.organization_memberships where user_id=actor and organization_id=o;
 update public.organization_memberships set status='active' where user_id=actor and organization_id=o;
 if private.sphere_permitted(p,'wordpress',t,actor,prev) then raise exception 'Stale authorization survived restoration';end if;
 if private.sphere_permitted(p,'wordpress',t,actor,(select updated_at from public.organization_memberships where user_id=actor and organization_id=o)) then raise exception 'Same-instant authorization accepted';end if;
end;$test$;

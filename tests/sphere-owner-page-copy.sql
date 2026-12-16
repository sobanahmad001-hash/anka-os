-- Only the public Work actions can create and review this synthetic copy.
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
update auth.users set raw_app_meta_data='{}' where id=md5('mm_owner')::uuid;
do $test$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('page')::uuid; actor uuid:=auth.uid();
 v uuid:=gen_random_uuid(); prior uuid; r uuid:=gen_random_uuid(); next_v uuid:=gen_random_uuid();
 member_id uuid:=md5('mm_staff')::uuid; other_org uuid:=gen_random_uuid(); receipt jsonb; s jsonb;
begin
 if not private.sphere_page_copy_owner(p,actor) then raise exception 'Ordinary owner unavailable';end if;
 insert into public.organizations(id,status) values(other_org,'active');
 insert into public.organization_memberships(organization_id,user_id,member_kind,role,status)
 values(other_org,member_id,'team','system_owner','active');
 if private.sphere_page_copy_owner(p,member_id) then raise exception 'Foreign organization owner';end if;
 prior:=(public.project_role_work(p,'read','page',c)->>'version')::uuid;
 perform public.project_role_work(p,'submit','page',c,v,prior,'{"copy":"The owner’s final page wording.","needs_design":false}');
 if exists(select from private.team_review_events where copy_version=v) then raise exception 'Auto-approved at submit';end if;
 if private.sphere_next_owner(p,'page',c) is distinct from actor then raise exception 'Owner review missing from queue';end if;
 begin perform public.project_role_work(p,'approve_copy','page',c,r,prior);
   raise exception 'Stale wording accepted';exception when serialization_failure then null;end;
 update public.organization_memberships set role='operations_admin' where organization_id=md5('org')::uuid and user_id=actor;
 begin perform public.project_role_work(p,'approve_copy','page',c,r,v);
   raise exception 'Operations admin self-review bypass';exception when insufficient_privilege then null;end;
 begin perform public.approve_website_page_content(md5('org')::uuid,p,c,v,r);
   raise exception 'Direct page-copy self-review bypass';exception when insufficient_privilege then null;end;
 update public.organization_memberships set role='system_owner' where organization_id=md5('org')::uuid and user_id=actor;
 update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=actor;
 if private.sphere_page_copy_owner(p,actor) then raise exception 'Restricted session';end if;
 update auth.users set raw_app_meta_data='{}' where id=actor;
 receipt:=public.project_role_work(p,'approve_copy','page',c,r,v);
 if public.project_role_work(p,'approve_copy','page',c,r,v) is distinct from receipt then raise exception 'Retry changed receipt';end if;
 if not exists(select from private.team_review_events ev where request_id=r and project_id=p and source_id=c
    and source_kind='page' and action='approve_copy' and copy_version=v and ev.actor=auth.uid() and owner_self_review)
   or not exists(select from private.project_shared_chat_messages where id=r and author_id=auth.uid()
    and evidence->>'version_id'=v::text and evidence->>'checksum'=encode(sha256(convert_to('The owner’s final page wording.','UTF8')),'hex'))
   then raise exception 'Missing owner decision or exact content checksum';end if;
 perform public.project_role_work(p,'submit','page',c,next_v,v,'{"copy":"Revised wording.","needs_design":true,"instructions":"Prepare the two layout frames."}');
 s:=public.project_role_work(p,'read','page',c);
 perform public.project_role_work(p,'approve_copy','page',c,gen_random_uuid(),next_v,jsonb_build_object('design_version',s#>'{design,id}'));
 s:=public.project_role_work(p,'read','page',c);
 if s->>'copy_approved' is distinct from next_v::text or s->>'approved'=next_v::text then raise exception 'Copy decision advanced design';end if;
 if not exists(select from private.work_content_versions where id=v and author=auth.uid() and body='The owner’s final page wording.') then
   raise exception 'Historical author or copy changed';end if;
end;$test$;

-- Synthetic owner and private renderer proof. The live Figma/WordPress binding
-- protocol is covered by its own suites; this fixture supplies its exact return shape.
alter table private.website_design_publication_sources add created_by uuid,add reply_id uuid;
alter table private.website_design_publication_qa add created_by uuid,add evidence text;
alter table private.website_design_publication_approvals add created_by uuid;
create function public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) returns jsonb language sql as $$
 select jsonb_build_object('source',private.website_figma_source($1,$2,$3,$4),'grant',jsonb_build_object('post_id',42,'target_id',md5('draft')::uuid,
 'site_id',md5('site')::uuid,'base_url','https://pilot.test'))
 from private.project_shared_chat_messages m where m.organization_id=$1 and m.project_id=$2 and m.evidence->>'page_id'=$3::text
 and m.id=$4 and $5=md5('draft-approval')::uuid and auth.uid()=md5('mm_owner')::uuid
$$;
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('title','Homepage','id',md5('page')::uuid,'url','https://pilot.test/','path','/')
$$;
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
update public.projects set owner_id=md5('mm_owner')::uuid where id=md5('Joined')::uuid;
update auth.users set raw_app_meta_data='{}' where id=md5('mm_owner')::uuid;
update public.engagements set status='active',project_id=md5('Joined')::uuid where id=md5('eng')::uuid;
insert into private.website_publication_targets(id,organization_id,project_id,engagement_id,connection_id,connection_revision,base_url,version_number,site_id)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('eng')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1,md5('site')::uuid);
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $test$
declare p uuid:=md5('Joined')::uuid;c uuid:=md5('page')::uuid;o uuid:=md5('org')::uuid;t uuid:=md5('target')::uuid;
 src uuid:=md5('source')::uuid; q uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); actor uuid:=auth.uid();
 reply uuid:=gen_random_uuid(); copy uuid; req uuid:=gen_random_uuid(); args jsonb; s jsonb; detail jsonb;
 assigned_task uuid;
 frame jsonb:='{"kind":"group","children":[{"kind":"heading","text":"Homepage"},{"kind":"disclosure","summary":"text","children":[{"kind":"paragraph","text":"Monday."}]}]}';
begin
 insert into private.website_paired_page_drafts values(md5('draft')::uuid,t,c,42,'/',actor,md5('work')::uuid);
 -- This fixture design was imported before the Work brief existed. Re-enable
 -- the real insert guard immediately; all following reads use the normal verifier.
 alter table private.project_shared_chat_messages disable trigger check_team_figma_insert;
 insert into private.project_shared_chat_messages(id,project_id,organization_id,channel,evidence)
 values(reply,p,o,'website',jsonb_build_object('action','website_figma_build','page_id',c,'checksum',repeat('b',64),'build',
   jsonb_build_object('executable',true,'source',jsonb_build_object('file_key','fixture'),'frames',jsonb_build_object('desktop',frame,'mobile',frame))));
 alter table private.project_shared_chat_messages enable trigger check_team_figma_insert;
 insert into private.website_design_publication_sources(id,organization_id,project_id,page_id,target_id,created_by,reply_id,proof)
 values(src,o,p,c,t,actor,reply,jsonb_build_object('source_sha256',repeat('a',64),'manifest',
   jsonb_build_object('renderer','anka-figma-blocks-v1','scope',jsonb_build_object('page_url','https://pilot.test/'),
   'origin','https://pilot.test','site_id',md5('site')::uuid,'payload_checksum',repeat('b',64),'draft_approval_id',md5('draft-approval')::uuid,
   'source_draft',jsonb_build_object('post_id',42,'version',repeat('e',64)),'page',jsonb_build_object('blocks_sha256',repeat('d',64)))));
 insert into private.website_design_publication_qa(id,source_id,created_by,evidence) values(q,src,actor,'Checked both layouts.');
 insert into private.website_design_publication_approvals(id,qa_id,created_by) values(a,q,actor);
 detail:=public.sphere_reviewed_draft(p,c);
 if detail->'desktop' is distinct from '["Homepage","text","Monday."]' or detail->'mobile' is distinct from detail->'desktop'
  or detail->'eligible' is distinct from 'false' then raise exception 'Unreviewed Work / reading order';end if;
 update private.project_work_briefs set detail='{"seo_title":"Home","seo_description":"Pilot site","needs_design":false}',
   approved_by=actor,approved_version=version_id,copy_approved_version=version_id,ready=true where project_id=p and source_id=c returning version_id into copy;
 insert into private.team_review_events(request_id,project_id,source_kind,source_id,copy_version,actor,action)
   values(gen_random_uuid(),p,'page',c,copy,actor,'review');
 s:=public.sphere_delivery_evidence(p,'page',c);
 perform public.sphere_delivery_evidence(p,'page',c,'seo',jsonb_build_object('package',s->'package','target',t,'request',gen_random_uuid()));
 if public.sphere_reviewed_draft(p,c)->'copy_matches' is distinct from 'false' then raise exception 'Incomplete page copy accepted';end if;
 -- Signed-draft adoption matches the actual reviewed Work text, whitespace excepted.
 -- Install a new submitted/reviewed fixture version rather than editing immutable history.
 insert into private.work_content_versions(id,project_id,document_id,version,title,body,previous_id,author)
 select gen_random_uuid(),p,document_id,version+1,title,E'Homepage\ntext\nMonday.',copy,actor from private.work_content_versions where id=copy returning id into copy;
 update private.project_work_briefs set version_id=copy,approved_version=copy,copy_approved_version=copy where project_id=p and source_id=c;
 insert into private.team_review_events(request_id,project_id,source_kind,source_id,copy_version,actor,action,created_at)
   values(gen_random_uuid(),p,'page',c,copy,actor,'review',now()-interval '1 second');
 if public.sphere_reviewed_draft(p,c)->'eligible' is distinct from 'false' then raise exception 'Existing unsubmitted design ignored';end if;
 -- Exercise the distinct case of an external page with no internal design assignment.
 delete from private.design_assignment_sources where project_id=p and source_kind='page' and source_id=c returning task_id into assigned_task;
 if public.sphere_reviewed_draft(p,c)->'eligible' is distinct from 'false' then raise exception 'Self-reviewed copy accepted';end if;
 -- Exercise a manager-authored copy with the same signed renderer proof.
 -- Roll back this branch before testing owner approval on the original copy.
 begin
   insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
     values(o,md5('mm_manager')::uuid,actor);
   update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_manager')::uuid;
   insert into public.project_manager_bindings(organization_id,user_id,project_id)
     values(o,md5('mm_manager')::uuid,p);
   perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
   perform set_config('fixture.role','anka_design_only',true);
   perform public.project_role_work(p,'submit','page',c,req,copy,jsonb_build_object(
      'copy',E'Homepage\ntext\nMonday.','needs_design',false,'seo_title','Home','seo_description','Pilot site'));
   perform public.project_role_work(p,'approve_copy','page',c,gen_random_uuid(),req);
   perform set_config('fixture.uid',actor::text,true);
   perform set_config('fixture.role','authenticated',true);
   if public.sphere_reviewed_draft(p,c)->'eligible' is distinct from 'true' then raise exception 'Manager copy receipt ignored';end if;
   update private.marketing_manager_grants set revoked_by=actor,revoked_at=now() where user_id=md5('mm_manager')::uuid;
   if public.sphere_reviewed_draft(p,c)->'eligible' is distinct from 'false' then raise exception 'Revoked approval eligible';end if;
   raise exception using errcode='Z0001',message='Restore owner scenario';
 exception when sqlstate 'Z0001' then null;
 end;
 -- An ordinary historical event cannot silently become an owner decision.
 -- Record a new exact-version action through the real Work API.
 perform public.project_role_work(p,'approve_copy','page',c,gen_random_uuid(),copy);
 if public.sphere_reviewed_draft(p,c)->'eligible' is distinct from 'true' then raise exception 'Explicit owner copy decision ignored';end if;
 insert into private.team_review_events(request_id,project_id,source_kind,source_id,copy_version,actor,action,created_at)
   values(gen_random_uuid(),p,'page',c,copy,md5('mm_manager')::uuid,'review',clock_timestamp());
 detail:=public.sphere_reviewed_draft(p,c);
 if detail->'eligible' is distinct from 'true' then raise exception 'Exact submitted and reviewed page barred: %',detail;end if;
 begin perform private.website_figma_source(o,p,c,reply);raise exception 'Unlinked source executed before adoption';exception when serialization_failure then null;end;
 args:=jsonb_build_object('request',req,'target',t,'package',detail->'package','method','signed_wordpress_draft','source',src,
 'qa',q,'approval',a,'copy',copy,'seo',detail#>'{seo,id}','note','Compared current copy and both layouts.',
 'checks','{"desktop":true,"mobile":true,"fonts":true,"links":true,"wording":true,"media":true,"forms":true,"seo_saved":true}'::jsonb);
 begin perform public.sphere_delivery_evidence(p,'page',c,'qa',args||jsonb_build_object('copy',gen_random_uuid()));
 raise exception 'Wrong copy accepted';exception when raise_exception then if sqlerrm='Wrong copy accepted' then raise;end if;end;
 begin perform public.sphere_delivery_evidence(p,'page',c,'qa',args#-'{checks,wording}');
 raise exception 'Missing attestation';exception when raise_exception then if sqlerrm='Missing attestation' then raise;end if;end;
 update private.website_design_publication_qa set created_at=now()-interval '2 days' where id=q;
 if public.sphere_reviewed_draft(p,c) is not null then raise exception 'Expired QA';end if;
 update private.website_design_publication_qa set created_at=now() where id=q;
 perform public.sphere_delivery_evidence(p,'page',c,'qa',args);
 if private.website_figma_source(o,p,c,reply)#>'{evidence,build,source,content}' is not null then raise exception 'Immutable source was rewritten';end if;
 if (public.sphere_delivery_evidence(p,'page',c,'qa',args)->'replayed') is distinct from 'true' then raise exception 'Retry failed';end if;
 s:=public.sphere_delivery_evidence(p,'page',c);
 if s#>>'{evidence,qa,method}' is distinct from 'signed_wordpress_draft' or s#>'{evidence,qa,preview}' is not null
   or s#>>'{evidence,qa,seo_evidence}' is distinct from 'saved_in_anka'
   or public.sphere_wordpress_readiness(p,c,t) is distinct from 'authorization' then raise exception 'Invalid saved evidence';end if;
 insert into private.design_assignment_sources(project_id,source_kind,source_id,task_id) values(p,'page',c,assigned_task);
 if private.sphere_draft_design_complete(p,c,s) is distinct from false or
  public.sphere_wordpress_readiness(p,c,t) is distinct from 'qa' then raise exception 'Unfinished assignment bypassed';end if;
 perform set_config('fixture.role','anka_design_only',true);
 begin perform public.sphere_reviewed_draft(p,c);raise exception 'Contributor read allowed';exception when insufficient_privilege then null;end;
end;$test$;

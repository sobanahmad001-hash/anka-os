-- Controlled team release fixture. All provider state is simulated and rolled back.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
insert into private.website_publication_targets(id,organization_id,project_id,connection_id,connection_revision,base_url,version_number)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1);
update public.engagements set status='active' where id=md5('eng')::uuid;
update private.website_publication_targets set engagement_id=md5('eng')::uuid where id=md5('target')::uuid;
insert into private.marketing_facebook_publish_accounts(organization_id,project_id,page_id,page_name,ciphertext,iv)
 values(md5('org')::uuid,md5('Joined')::uuid,'12','Pilot','test-cipher','test-iv');
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.sphere_publishing_access(md5('Joined')::uuid,'grant',md5('mm_manager')::uuid,'wordpress',md5('target')::uuid);
select public.sphere_publishing_access(md5('Joined')::uuid,'grant',md5('mm_manager')::uuid,'facebook',md5('12')::uuid);
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('title','Homepage','id',md5('page')::uuid,'url','https://pilot.test/','path','/')
$$;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('page')::uuid; t uuid:=md5('target')::uuid;
 q uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); cmd uuid:=gen_random_uuid();
 s jsonb; args jsonb; actor uuid:=auth.uid(); receipt uuid:=gen_random_uuid();
begin
 perform set_config('request.path','/rpc/sphere_delivery_evidence',true);
 perform public.hybrid_oauth_api_guard();
 update private.project_work_briefs set detail='{"seo_title":"Home","seo_description":"Pilot site","needs_design":false}',
  approved_by=actor,approved_version=version_id,copy_approved_version=version_id,ready=true where project_id=p and source_id=c;
 insert into private.page_seo_versions(id,organization_id,project_id,page_id,page_url,version,fields,created_by)
 values(gen_random_uuid(),md5('org')::uuid,p,c,'https://pilot.test/',1,'{"canonical":"https://pilot.test/","indexing":"index"}',actor);
 s:=public.sphere_delivery_evidence(p,'page',c);
 args:=jsonb_build_object('package',s->>'package','target',t,'request',receipt);
 perform public.sphere_delivery_evidence(p,'page',c,'seo',args);
 perform public.sphere_delivery_evidence(p,'page',c,'seo',args);
 if not exists(select from private.page_seo_versions where id=receipt and version=2 and fields->>'canonical'='https://pilot.test/'
   and fields->>'title'='Home') then raise exception 'SEO merge lost'; end if;
 if private.sphere_page_ready(p,c,t) then raise exception 'Unstaged release';end if;
 insert into private.website_paired_page_drafts values(gen_random_uuid(),t,c,42,'/');
 insert into private.website_design_publication_sources(id,organization_id,project_id,page_id,target_id,proof)
 values(md5('source')::uuid,md5('org')::uuid,p,c,t,'{}');
 insert into private.website_design_publication_qa(id,source_id) values(q,md5('source')::uuid);
 insert into private.website_design_publication_approvals(id,qa_id) values(a,q);
 s:=public.sphere_delivery_evidence(p,'page',c);
 if s->>'state' is distinct from 'qa' then raise exception 'Wrong staged state %',s;end if;
 args:=jsonb_build_object('request',gen_random_uuid(),'package',s->>'package','target',t,
  'rendered','wrong','note','Checked staging','checks','{"private":true,"desktop":true,"mobile":true,"forms":true,"links":true,"seo":true,"media":true}'::jsonb);
 begin perform public.sphere_delivery_evidence(p,'page',c,'qa',args);raise exception 'Mismatch accepted';
 exception when raise_exception then if sqlerrm not like 'Rendered copy%' then raise;end if;end;
 begin perform public.sphere_delivery_evidence(p,'page',c,'qa',args||'{"rendered":"Homepage text"}');
  raise exception 'Missing HTML accepted';exception when raise_exception then if sqlerrm not like 'Inspect this exact HTML%' then raise;end if;end;
 args:=jsonb_set(args,'{checks,fonts}','true')||jsonb_build_object('preview',jsonb_build_object('source',md5('source')::uuid,
   'post',42,'title','Home','description','Pilot site','digest',repeat('a',64),'desktop',1440,'mobile',390,'overflow',false));
 perform public.sphere_delivery_evidence(p,'page',c,'qa',args||'{"rendered":"Homepage text"}');
 perform public.sphere_delivery_evidence(p,'page',c,'authorize',args||jsonb_build_object('qa',args->>'request','request',gen_random_uuid(),'confirmed',true));
 if not private.sphere_page_ready(p,c,t,q,a) or not private.sphere_seo_ready(p,c,t,receipt)
   or private.sphere_page_ready(p,c,t,gen_random_uuid(),a) then raise exception 'Incorrect source cleared';end if;
 insert into private.website_publication_reviews(id,target_id,kind,source_selection,snapshot,created_by,created_at)
 values(r,t,'publication',jsonb_build_array(jsonb_build_object('qa_receipt_id',q,'approval_id',a)),
   jsonb_build_object('pages',jsonb_build_array(jsonb_build_object('page_id',c,'qa',jsonb_build_object('receipt_id',q),
    'release_approval',jsonb_build_object('id',a)))),actor,clock_timestamp());
 perform set_config('fixture.role','service_role',true);
 insert into private.website_publication_commands(id,review_id,created_by) values(cmd,r,actor);
 perform public.sphere_wordpress_dispatch(p,actor,t,r);
 if private.sphere_website_state(p,c)<>'reconcile' then raise exception 'Unknown result lost';end if;
 insert into private.website_publication_results values(cmd,'succeeded',jsonb_build_object('backup_snapshot_sha256',repeat('a',64)));
 perform set_config('fixture.role','anka_design_only',true);
 begin perform public.sphere_delivery_evidence(p,'page',c,'verify',args||jsonb_build_object('request',gen_random_uuid(),'command',cmd,'url','https://pilot.test/','checked',true));
   raise exception 'Missing verification accepted'; exception when raise_exception then if sqlerrm not like 'Verify the exact live SEO%' then raise;end if;end;
 perform set_config('fixture.role','service_role',true);
 perform public.sphere_website_manager_command(p,c,t,actor,args->>'package','observation',
  jsonb_build_object('version',receipt,'post',42,'url','https://pilot.test/','observation','{"applied":true,"state":"verified","status":200}'::jsonb));
 perform set_config('fixture.role','anka_design_only',true);
 perform public.sphere_delivery_evidence(p,'page',c,'verify',args||jsonb_build_object('request',gen_random_uuid(),'command',cmd,'url','https://pilot.test/','checked',true));
 if private.sphere_website_state(p,c)<>'verified' then raise exception 'Receipt not verified';end if;
 update private.project_work_briefs set approved_version=null where project_id=p and source_id=c;
 if private.sphere_website_state(p,c)='verified' or private.sphere_seo_ready(p,c,t,receipt) then raise exception 'Stale publication';end if;
 if private.sphere_website_state(p,'f32b29d5-702d-48c2-8d9e-13c047fd2f2b')<>'hold' then raise exception 'Missing hold';end if;
end;$$;

do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; t uuid:=md5('12')::uuid;
 org uuid:=md5('org')::uuid; task uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
 designer uuid:=md5('designer')::uuid; s jsonb; args jsonb; manager uuid:=auth.uid(); k text:='project_task';
 authz uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid(); attempt uuid:=gen_random_uuid();
begin
 update public.tasks set due_date=current_date where id=c;
 insert into public.tasks(id,project_id,organization_id,department_id,status,title,assigned_to)
 values(task,p,org,'design','ready','Test reel',designer);
 insert into private.design_assignment_sources values(p,k,c,task);
 insert into public.files(id,organization_id,project_id,uploaded_by,storage_bucket,storage_path,checksum,file_name,mime_type,size_bytes)
 values(f,org,p,designer,'work-card-files',concat_ws('/',p,designer,'design',k,task,repeat('a',64)),repeat('a',64),'pilot.png','image/png',10485760);
 insert into public.deliverable_versions(id,organization_id,project_id,version_number,created_by,review_status,file_id,client_approval_required)
 values(d,org,p,1,designer,'ready_for_client_review',f,false);
 insert into private.design_card_versions values(gen_random_uuid(),p,k,task,d,designer,'{}');
 insert into private.project_team_design_inputs values(d,md5('copy2')::uuid);
 update private.project_work_briefs set detail='{"needs_design":true}',ready=true,approved_by=manager,approved_version=version_id,
   copy_approved_version=version_id,approved_design_version=d where project_id=p and source_id=c;
 if public.sphere_delivery_evidence(p,k,c)->>'state' is distinct from 'automatic' then raise exception 'Image rejected % %',public.sphere_delivery_evidence(p,k,c),private.team_package(p,k,c);end if;
 -- A future image plan must fail closed if a grant is removed between reservation and dispatch.
 declare
   msg jsonb; plan jsonb; attempt_row jsonb; claim_id uuid;
 begin
   update public.tasks set due_date=current_date+2 where id=c;
   msg:=public.team_marketing_delivery(p,k,c);
   if msg->>'publisher' is distinct from 'true' then raise exception 'Granted manager unavailable';end if;
   plan:=jsonb_build_object('day',current_date+2,'time','12:00','zone','UTC','copy',msg#>>'{package,copy}',
      'request',gen_random_uuid(),'design',d,'page_id','12','revision',0,'delegated',true);
   begin perform public.team_marketing_delivery(p,k,c,'authorize',plan);raise exception 'Delegation accepted';
    exception when insufficient_privilege then null;end;
   plan:=plan||'{"delegated":false}'::jsonb;
   attempt_row:=public.team_marketing_delivery(p,k,c,'authorize',plan);
   if attempt_row<>public.team_marketing_delivery(p,k,c,'authorize',plan) then raise exception 'Duplicate plan';end if;
   claim_id:=(public.team_marketing_delivery(p,k,c,'begin',attempt_row)->>'claim')::uuid;
   if claim_id is null or public.team_marketing_delivery(p,k,c,'begin',attempt_row)->>'state' is distinct from 'sending'
    then raise exception 'Duplicate trigger';end if;
   perform set_config('fixture.role','service_role',true);
   perform public.team_facebook_context(org,p,k,c,(attempt_row->>'id')::uuid,manager,claim_id);
   update private.sphere_publishers set revoked_at=clock_timestamp() where project_id=p and manager_id=manager;
   begin perform public.team_facebook_context(org,p,k,c,(attempt_row->>'id')::uuid,manager,claim_id);
    raise exception 'Revoked after reservation';exception when insufficient_privilege then null;end;
   raise exception 'rollback synthetic provider attempt' using errcode='ZQ001';
 exception when sqlstate 'ZQ001' then null;end;
 update public.files set size_bytes=10485761 where id=f;
 if private.sphere_manual_state(p,k,c) is distinct from 'manual' then raise exception 'Oversize image accepted';end if;
 update public.files set size_bytes=1234,mime_type='video/mp4',file_name='pilot.mp4' where id=f;
 update public.deliverable_versions set client_approval_required=true where id=d;
 if private.sphere_manual_state(p,k,c) is distinct from 'client' then raise exception 'Client gate missing';end if;
 update public.deliverable_versions set review_status='client_approved' where id=d;
 s:=public.sphere_delivery_evidence(p,k,c);
 if s->>'state' is distinct from 'manual' then raise exception 'Reel not routed %',s;end if;
 args:=jsonb_build_object('request',authz,'target',t,'package',s->>'package','confirmed',true);
 perform set_config('fixture.uid',md5('planner')::uuid::text,true);
 begin perform public.sphere_delivery_evidence(p,k,c,'authorize',args);raise exception 'Marketer authorized';
 exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',manager::text,true);
 perform public.sphere_delivery_evidence(p,k,c,'authorize',args);
 args:=args||jsonb_build_object('request',receipt,'authorization',authz,'account','12','url','https://www.facebook.com/reel/1234/','published',clock_timestamp());
 insert into private.marketing_destination_deliveries(id,organization_id,project_id,engagement_id,record_kind,record_id,destination,mode,caption,
    facebook_page_id,due_at,timezone,state,approved_by,attempt_id)
 values(attempt,org,p,md5('eng')::uuid,k,c,'Facebook','automatic','Post this','12',now(),'UTC','unknown',manager,gen_random_uuid());
 begin perform public.sphere_delivery_evidence(p,k,c,'receipt',args);raise exception 'Uncertain attempt overwritten';
 exception when raise_exception then if sqlerrm not like 'Reconcile%' then raise;end if;end;
 delete from private.marketing_destination_deliveries where id=attempt;
 begin perform public.sphere_delivery_evidence(p,k,c,'receipt',args||'{"account":"13"}');raise exception 'Wrong Page accepted';
 exception when raise_exception then if sqlerrm not like 'Check the Facebook%' then raise;end if;end;
 perform public.sphere_delivery_evidence(p,k,c,'receipt',args);
 perform public.sphere_delivery_evidence(p,k,c,'receipt',args);
 if private.sphere_manual_state(p,k,c) is distinct from 'verification' then raise exception 'Unverified receipt closed';end if;
 perform public.sphere_delivery_evidence(p,k,c,'verify',args||jsonb_build_object('request',gen_random_uuid(),'receipt',receipt,
  'checked',true,'note','Inspected reel on correct account'));
 if private.sphere_manual_state(p,k,c) is distinct from 'verified' then raise exception 'Inspection not retained';end if;
 update private.marketing_facebook_publish_accounts set page_id='13' where project_id=p;
 if private.sphere_manual_state(p,k,c)='verified' then raise exception 'Verified wrong account';end if;
end;$$;

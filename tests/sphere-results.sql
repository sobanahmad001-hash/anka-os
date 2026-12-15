insert into private.marketing_manager_grants(organization_id,user_id,granted_by) values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_manager')::uuid;
insert into public.project_manager_bindings(organization_id,user_id,project_id) values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; o uuid:=md5('org')::uuid; b uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); q jsonb; payload jsonb;
begin
 insert into public.project_reporting_bindings values(b,o,p,md5('connection')::uuid,md5('engagement')::uuid,md5('brand')::uuid,'meta_facebook_page','77','marketing');
 insert into public.project_reporting_binding_revisions values(gen_random_uuid(),o,p,b,'enabled',1,'ok');
 insert into public.project_reporting_observations values(gen_random_uuid(),o,p,b,1,'ok','verified','clicks','Clicks',10,'clicks',current_date,current_date,'{}','d',now()-interval '1 day',now()-interval '1 day',now()-interval '1 hour','complete','available',null,null);
 q:=public.sphere_results(p);
 if q#>>'{sources,0,state}' is distinct from 'stale' or q#>>'{sources,0,owner}' is distinct from auth.uid()::text or q->>'logged' is not null then raise exception 'Missing stale state %',q; end if;
 perform public.sphere_results(p,'assign',gen_random_uuid(),jsonb_build_object('owner',auth.uid(),'binding',b));
 insert into public.project_reporting_sync_events values(gen_random_uuid(),o,p,b,1,'ok','rate_limited',now()-interval '10 minute',now()+interval '5 minute');
 if public.sphere_results(p)#>>'{sources,0,state}' is distinct from 'rate_limited' then raise exception 'Lost outage';end if;
 update public.project_reporting_observations set last_success_at=now(),retrieved_at=now(),fresh_until=now()+interval '2 hours';
 if public.sphere_results(p)#>>'{sources,0,state}' is distinct from 'healthy' then raise exception 'No recovery';end if;
 insert into public.time_logs values(p,now(),now(),120);
 payload:=jsonb_build_object('period',q->>'month','currency','USD','hours','10','fee','100','direct','5','rate','10');
 perform public.sphere_results(p,'capacity',req,payload);
 perform public.sphere_results(p,'capacity',req,payload);
 if (public.sphere_results(p)->>'margin')::numeric is distinct from 75::numeric then raise exception 'Wrong margin';end if;
 begin perform public.sphere_results(p,'review',gen_random_uuid(),'{}');raise exception 'Accepted no proof';
 exception when raise_exception then if sqlerrm not like 'Reopen the currently%' then raise;end if;end;
 perform set_config('fixture.uid',md5('both')::uuid::text,true);
 begin perform public.sphere_results(p);raise exception 'Contributor crossed role';exception when insufficient_privilege then null;end;
end;$$;
-- Approved manual creative and verified receipt, plus a real follow-up plan.
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; o uuid:=md5('org')::uuid; m uuid:=md5('mm_manager')::uuid;
 d uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); designer uuid:=md5('designer')::uuid;
 ver uuid:=gen_random_uuid(); q jsonb; metrics uuid; cmd uuid:=gen_random_uuid(); payload jsonb; response jsonb;
begin
 perform set_config('fixture.uid',m::text,true);
 insert into private.marketing_facebook_publish_accounts(organization_id,project_id,page_id,page_name,ciphertext,iv)
 values(o,p,'77','Sample page','test','test');
 insert into public.tasks(id,project_id,organization_id,department_id,status,title,assigned_to)
 values(t,p,o,'design','ready','Design',designer);
 insert into private.design_assignment_sources values(p,'project_task',c,t);
 insert into public.files(id,organization_id,project_id,uploaded_by,storage_bucket,storage_path,checksum,file_name,mime_type,size_bytes)
 values(f,o,p,designer,'work-card-files',concat_ws('/',p,designer,'design',t),repeat('a',64),'reel.mp4','video/mp4',100);
 insert into public.deliverable_versions(id,organization_id,project_id,version_number,created_by,review_status,file_id,client_approval_required)
 values(d,o,p,1,designer,'ready_for_client_review',f,false);
 insert into private.design_card_versions values(gen_random_uuid(),p,'project_task',t,d,designer,'{}');
 insert into private.project_team_design_inputs values(d,md5('copy2')::uuid);
 update private.project_work_briefs set detail='{"needs_design":true}',ready=true,approved_by=m,approved_version=version_id,
    copy_approved_version=version_id,approved_design_version=d where project_id=p and source_id=c;
 q:=private.sphere_release_context(p,'project_task',c);
 insert into private.sphere_release_evidence(request_id,project_id,source_kind,source_id,package,action,actor,input_digest,proof,created_at)
 values(ver,p,'project_task',c,q->>'package','verify',m,'test','{}',now()-interval '1 hour');
 update public.project_reporting_observations set dimensions=jsonb_build_object('release_id',ver) returning id into metrics;
 insert into public.sales_records values(gen_random_uuid(),o,'contact','team',false,now(),jsonb_build_object('sphere_project_id',p,'sphere_release_id',ver)),
    (gen_random_uuid(),o,'contact','private',false,now(),jsonb_build_object('sphere_project_id',p,'sphere_release_id',ver));
 perform public.set_team_work_plan(p,'guideline_general',p,md5('both')::uuid,current_date+5,'normal',0);
 q:=public.sphere_results(p);
 if q#>>'{releases,0,proof}' is distinct from ver::text or q#>>'{releases,0,sales,contacts}' is distinct from '1'
    or q#>>'{releases,0,observations,0,id}' is distinct from metrics::text then raise exception 'Missing release linkage %',q; end if;
 payload:=jsonb_build_object('proof',ver,'observation',metrics,'decision','revise','reason','Low response','next','Check CTA','next_source',p,'next_kind','guideline_general');
 response:=public.sphere_results(p,'review',cmd,payload);
 if response is distinct from public.sphere_results(p,'review',cmd,payload) then raise exception 'Retry differs'; end if;
 update public.project_reporting_observations set fresh_until=now()-interval '1 second';
 begin perform public.sphere_results(p,'review',gen_random_uuid(),payload);raise exception 'Stale review accepted';
 exception when raise_exception then if sqlerrm not like 'Choose current evidence%' then raise; end if;end;
end;$$;

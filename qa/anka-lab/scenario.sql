-- Load in the isolated, in-memory test fixture only. Identities are fictional.
update public.projects set name='Juniper Fold',engagement_type='internal',client_id=null where id=md5('Joined')::uuid;
delete from public.engagements where project_id=md5('Joined')::uuid;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
insert into public.project_manager_bindings(organization_id,user_id,project_id)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,secret_name)
 values(md5('connector')::uuid,md5('org')::uuid,'verified','openai','ANKA_OPENAI_TEST');
insert into public.context_chat_organization_models values(md5('model')::uuid,'gpt-6-luna',md5('connector')::uuid,md5('org')::uuid,null);

do $$
declare p uuid:=md5('Joined')::uuid; w uuid:=md5('both')::uuid; m uuid:=md5('mm_manager')::uuid;
 org uuid:=md5('org')::uuid; v uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); scope uuid:=gen_random_uuid();
 source uuid; ix integer; allowance bigint:=current_setting('fixture.lab_cap')::bigint;
begin
 if allowance not between 1 and 1000000 then raise exception 'Test allowance exceeded';end if;
 insert into private.work_content_versions(id,project_id,document_id,version,title,body,author)
 values(v,p,v,1,'Guidelines','Juniper Fold is a fictional paper craft studio for adults. Use a friendly and precise tone. Omit prices, schedules, addresses, guarantees and contact details.',w);
 insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,detail,ready,approved_version,approved_by)
 values(p,'guideline_general',p,v,'{}',true,v,m)
 on conflict(project_id,source_kind,source_id) do update set version_id=v,approved_version=v,ready=true,approved_by=m;
 perform public.sphere_prepare(p,'enable',jsonb_build_object('brand',v,'cap',allowance,'days',1,'model',md5('model')::uuid,'single_draft',true));
 insert into public.project_service_scopes(id,organization_id,project_id,service_id,status) values(scope,org,p,gen_random_uuid(),'active');
 insert into private.sphere_plan_receipts(request_id,project_id,actor,input,result) values(r,p,m,'{"objectives":"Encourage adult beginners to request an outline."}','{}');
 perform set_config('fixture.uid',m::text,true);
 perform set_config('fixture.role','anka_design_only',true);
 for ix in 1..2 loop
  source:=gen_random_uuid();
  insert into public.tasks(id,project_id,organization_id,title,status,assigned_to,department_id)
   values(source,p,org,case when ix=1 then 'Introduction to paper folding' else 'Second assignment outside this trial' end,'ready',w,'content');
  insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,brief,needs_design,review_owner)
   values(p,'project_task',source,'task',r,ix,scope,
    'Write a short introduction to a beginner paper-folding workshop. Participants learn a basic fold and make a small paper bird. Materials are provided. Invite them to request an outline. Include a design brief.',true,m);
  perform public.set_team_work_plan(p,'project_task',source,w,current_date,'normal',0);
 end loop;
 perform set_config('fixture.role','service_role',true);
end;$$;

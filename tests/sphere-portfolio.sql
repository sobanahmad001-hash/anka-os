update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by) values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id) values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$
declare p uuid:=md5('Joined')::uuid; m uuid:=md5('mm_manager')::uuid; org uuid:=md5('org')::uuid; k text:='project_task'; s uuid:=md5('cal')::uuid;
 cid uuid:=gen_random_uuid(); sender text:='test@example.test'; target uuid; args jsonb; info jsonb; job jsonb; due date:=current_date+8;
begin
 while extract(isodow from due)>5 loop due:=due+1;end loop;
 update private.marketing_activity_details set channel='email' where project_id=p and record_id=s;
 update private.project_work_briefs set detail='{"needs_design":false}',ready=true,approved_by=m,approved_version=version_id,copy_approved_version=version_id,approved_design_version=null
 where project_id=p and source_id=s;
 insert into sales_private.reach_campaigns(id,org_id,project_id,revision,title,sender,subject,body,audience,state)
 values(cid,org,p,1,'First campaign',sender,'Subject','Replaced',array[gen_random_uuid()],'draft');
 target:=md5(p::text||':'||sender)::uuid;
 perform public.sphere_publishing_access(p,'grant',m,'reach',target);
 perform set_config('fixture.uid',m::text,true); perform set_config('fixture.role','anka_design_only',true);
 perform set_config('request.path','/rpc/sphere_email',true);perform public.hybrid_oauth_api_guard();
 info:=public.sphere_email(p,k,s);
 if info->>'version' is null or info::text like '%consent@example%' then raise exception 'Missing approved email or disclosed audience %',info;end if;
 args:=jsonb_build_object('version',info->>'version','campaign',cid,'revision',1,'brand','Test Brand');
 perform public.sphere_email(p,k,s,'link',args);perform public.sphere_email(p,k,s,'link',args);
 if not exists(select from sales_private.reach_campaigns where id=cid and revision=2 and state='draft' and body=(select body from private.work_content_versions where id=(info->>'version')::uuid))
 then raise exception 'Exact version lost';end if;
 update sales_private.reach_campaigns set state='approved',approved_revision=2 where id=cid;
 begin update sales_private.reach_campaigns set state='scheduled',due_at=now() where id=cid;raise exception 'Early schedule';exception when insufficient_privilege then null;end;
 args:=args||jsonb_build_object('zone','UTC','revision',2,'local_time',due::text||' 15:00');
 perform public.sphere_email(p,k,s,'schedule',args);
 job:=public.sales_reach_worker(org,'claim',due+time '15:01','{"protocol":"team-v1"}');
 if job->>'brand' is distinct from 'Test Brand' then raise exception 'Wrong claim %',job;end if;
 update private.sphere_publishers set revoked_at=clock_timestamp() where manager_id=m;
 if public.sales_reach_worker(org,'dispatch',due+time '15:02',job||'{"provider_id":"test","protocol":"team-v1"}')->>'state' is distinct from 'blocked' then raise exception 'Revoked dispatch';end if;
 if exists(select from sales_private.reach_dispatches) then raise exception 'Unexpected send';end if;
 perform set_config('fixture.uid',md5('planner')::uuid::text,true);
 begin perform public.sphere_email(p,k,s);raise exception 'Exposed email';exception when insufficient_privilege then null;end;
end;$$;

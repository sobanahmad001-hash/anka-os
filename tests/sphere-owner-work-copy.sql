-- Submit and review each non-page kind through the ordinary owner Work flow.
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
update auth.users set raw_app_meta_data='{}' where id=md5('mm_owner')::uuid;
do $test$
declare
 p uuid:=md5('Joined')::uuid; o uuid:=md5('org')::uuid; work_id uuid:=gen_random_uuid(); task_id uuid:=gen_random_uuid();
 v uuid; prior uuid; req uuid; rec record; result jsonb; checks integer:=0;
begin
 insert into public.work_items(id,project_id,organization_id,department_id,title,status)
 values(work_id,p,o,'marketing','Email copy','not_started');
 insert into public.tasks(id,project_id,organization_id,department_id,title,status,created_by,user_id)
 values(task_id,p,o,'marketing','Calendar copy','ready',auth.uid(),auth.uid());
 insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel)
 values(o,p,md5('eng')::uuid,'engagement_work_item',work_id,'email-copy','email'),
       (o,p,md5('eng')::uuid,'project_task',task_id,'post-copy','content');
 for rec in select * from (values ('guideline_general',p),('project_task',task_id),('engagement_work_item',work_id)) as cards(kind,id) loop
   prior:=(public.project_role_work(p,'read',rec.kind,rec.id)->>'version')::uuid;
   v:=gen_random_uuid(); req:=gen_random_uuid();
   perform public.project_role_work(p,'submit',rec.kind,rec.id,v,prior,jsonb_build_object('copy','Approved words for '||rec.kind,'needs_design',false));
   if exists(select from private.team_review_events where copy_version=v) then raise exception 'Automatic copy approval';end if;
   if private.sphere_next_owner(p,rec.kind,rec.id) is distinct from auth.uid() then raise exception 'Owner missing from % queue',rec.kind;end if;
   update public.organization_memberships set role='operations_admin' where organization_id=o and user_id=auth.uid();
   begin perform public.project_role_work(p,'review',rec.kind,rec.id,req,v);raise exception 'Operations admin reviewed own Work';
     exception when insufficient_privilege then null;end;
   update public.organization_memberships set role='system_owner' where organization_id=o and user_id=auth.uid();
   result:=public.project_role_work(p,'review',rec.kind,rec.id,req,v);
   if public.project_role_work(p,'review',rec.kind,rec.id,req,v) is distinct from result then raise exception 'Unequal retry';end if;
   if not exists(select from private.team_review_events where request_id=req and project_id=p and source_kind=rec.kind
     and source_id=rec.id and copy_version=v and actor=auth.uid() and owner_self_review)
     or public.project_role_work(p,'read',rec.kind,rec.id)->>'approved' is distinct from v::text
     then raise exception 'Missing exact % decision',rec.kind;end if;
   checks:=checks+1;
 end loop;
 if checks<>3 or exists(select from private.sphere_release_evidence where project_id=p) then raise exception 'Unexpected release action';end if;
end;$test$;

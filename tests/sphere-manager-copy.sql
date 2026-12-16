-- Disposable fixture. The manager can decide only on a submitted version,
-- with a separate, retry-safe approval and no additional release authority.
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_manager')::uuid;
insert into public.project_manager_bindings(organization_id,user_id,project_id)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $test$
declare
 p uuid:=md5('Joined')::uuid; o uuid:=md5('org')::uuid; work_id uuid:=gen_random_uuid(); task_id uuid:=gen_random_uuid();
 v uuid; prior uuid; req uuid; rec record; result jsonb; op text; c uuid:=md5('page')::uuid;
begin
 if private.sphere_copy_manager(gen_random_uuid(),auth.uid()) or private.sphere_copy_manager(p,md5('both')::uuid)
   then raise exception 'Wrong manager scope';end if;
 insert into public.work_items(id,project_id,organization_id,department_id,title,status)
 values(work_id,p,o,'marketing','Feed copy','not_started');
 insert into public.tasks(id,project_id,organization_id,department_id,title,status,created_by,user_id)
 values(task_id,p,o,'marketing','Calendar copy','ready',auth.uid(),auth.uid());
 insert into private.marketing_activity_details(organization_id,project_id,engagement_id,record_kind,record_id,activity_key,channel)
 values(o,p,md5('eng')::uuid,'engagement_work_item',work_id,'feed-copy','social'),
       (o,p,md5('eng')::uuid,'project_task',task_id,'post-copy','content');
 for rec in select * from (values ('page',c),('guideline_general',p),('project_task',task_id),('engagement_work_item',work_id)) as cards(kind,id) loop
   prior:=(public.project_role_work(p,'read',rec.kind,rec.id)->>'version')::uuid;
   v:=gen_random_uuid(); req:=gen_random_uuid(); op:=case when rec.kind='page' then 'approve_copy' else 'review' end;
   perform public.project_role_work(p,'submit',rec.kind,rec.id,v,prior,jsonb_build_object('copy','Submitted words for '||rec.kind,'needs_design',false));
   if exists(select from private.team_review_events where copy_version=v) then raise exception 'Automatic approval';end if;
   if private.sphere_next_owner(p,rec.kind,rec.id) is distinct from auth.uid() then raise exception 'Manager missing from % queue',rec.kind;end if;
   begin perform public.project_role_work(p,op,rec.kind,rec.id,req,gen_random_uuid());
     raise exception 'Stale version accepted';exception when serialization_failure then null;end;
   begin
     update private.marketing_manager_grants set revoked_by=md5('mm_owner')::uuid,revoked_at=now() where user_id=auth.uid();
     perform public.project_role_work(p,op,rec.kind,rec.id,req,v);
     raise exception 'Revoked manager accepted';exception when insufficient_privilege then null;end;
   result:=public.project_role_work(p,op,rec.kind,rec.id,req,v);
   if public.project_role_work(p,op,rec.kind,rec.id,req,v) is distinct from result then raise exception 'Unequal retry';end if;
   if not exists(select from private.team_review_events where request_id=req and project_id=p and source_kind=rec.kind
     and source_id=rec.id and copy_version=v and actor=auth.uid() and manager_self_review and not owner_self_review)
     or public.project_role_work(p,'read',rec.kind,rec.id)->>'approved' is distinct from v::text
     then raise exception 'Missing exact % decision',rec.kind;end if;
 end loop;
 prior:=(public.project_role_work(p,'read','page',c)->>'version')::uuid;
 v:=gen_random_uuid();
 perform public.project_role_work(p,'submit','page',c,v,prior,'{"copy":"New version","needs_design":true,"instructions":"Prepare the frames."}');
 result:=public.project_role_work(p,'read','page',c);
 if result->>'approved' is not null then raise exception 'Approval carried over';end if;
 perform public.project_role_work(p,'approve_copy','page',c,gen_random_uuid(),v,jsonb_build_object('design_version',result#>'{design,id}'));
 result:=public.project_role_work(p,'read','page',c);
 if result->>'copy_approved' is distinct from v::text or result->>'approved' is not null
    or exists(select from private.sphere_release_evidence where project_id=p) then raise exception 'Design or release advanced';end if;
end;$test$;

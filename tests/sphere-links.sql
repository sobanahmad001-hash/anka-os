-- Exercise only against the disposable team-release fixtures.
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('mm_manager')::uuid;
insert into public.project_manager_bindings(organization_id,user_id,project_id)
values(md5('org')::uuid,md5('mm_manager')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; w uuid:=md5('both')::uuid; m uuid:=md5('mm_manager')::uuid;
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); q jsonb; v uuid:=gen_random_uuid();
begin
 insert into private.sphere_plan_receipts(request_id,project_id,actor,input,result) values(r,p,m,'{}','{}');
 insert into public.tasks(id,project_id,organization_id,title,status,assigned_to,department_id)
 select x,p,md5('org')::uuid,'Task '||x,'ready',w,'content' from unnest(array[a,b]) x;
 insert into private.sphere_plan_items(project_id,source_kind,source_id,item_type,request_id,position,service_scope_id,brief,needs_design,review_owner,depends_kind,depends_id)
 values(p,'project_task',a,'task',r,1,gen_random_uuid(),'First task',false,m,null,null),
       (p,'project_task',b,'task',r,2,gen_random_uuid(),'Second task',false,m,'project_task',a);
 perform public.set_team_work_plan(p,'project_task',a,w,current_date,'normal',0);
 perform public.set_team_work_plan(p,'project_task',b,w,current_date,'normal',0);
 q:=public.my_team_queue();
 if not exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'id'=b::text and c#>>'{dependency,id}'=a::text)
  or not exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'item_type'='legacy')
  or exists(select from jsonb_array_elements(q#>'{0,cards}') c where c->>'department'='sales')
  then raise exception 'Reconciliation or dependencies missing %',q; end if;

 declare legacy jsonb; choice jsonb;
 begin
 select c into strict legacy from jsonb_array_elements(q#>'{0,cards}') c where c->>'item_type'='legacy' limit 1;
 choice:=jsonb_build_object('decision','linked','kind','project_task','id',a,'reason','This is assigned','fingerprint',legacy->>'fingerprint');
 perform public.sphere_reconcile(p,legacy->>'kind',(legacy->>'id')::uuid,choice);
 if not exists(select from jsonb_array_elements(public.my_team_queue()#>'{0,cards}') x where x#>>'{review,related_id}'=a::text) then raise exception 'Missing reconciliation';end if;
 begin perform public.sphere_reconcile(p,legacy->>'kind',(legacy->>'id')::uuid,choice);raise exception 'Stale revision accepted';exception when raise_exception then if sqlerrm not like 'Refresh the source%' then raise;end if;end;
 end;
end;$$;

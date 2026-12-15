update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; writer uuid:=md5('both')::uuid; q jsonb;
begin
 perform set_config('request.path','/rpc/my_team_queue',true);perform public.hybrid_oauth_api_guard();
 q:=public.my_team_queue();
 if jsonb_array_length(q)<>1 or q#>>'{0,writers,0,id}' is distinct from writer::text then raise exception 'Manager queue mismatch: %',q; end if;
 perform set_config('request.path','/rpc/set_team_work_plan',true);perform public.hybrid_oauth_api_guard();
 begin perform public.set_team_work_plan(p,'page',s,md5('writer')::uuid,null,'normal',0);raise exception 'Removed writer assigned';exception when invalid_parameter_value then null;end;
 begin perform public.set_team_work_plan(md5('Future')::uuid,'page',s,writer,null,'normal',0);raise exception 'Managed other project';exception when insufficient_privilege then null;end;
 if public.set_team_work_plan(p,'page',s,writer,'2027-02-01','urgent',0)<>1 then raise exception 'Unexpected revision';end if;
 begin perform public.set_team_work_plan(p,'page',s,writer,null,'normal',0);raise exception 'Stale update accepted';exception when serialization_failure then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('both')::uuid::text,true);
set local role anka_design_only;
do $$declare q jsonb:=public.my_team_queue();begin
 if q#>'{0,writers}'<>'[]' or not exists(select from jsonb_array_elements(q#>'{0,cards}') c
   where c->>'id'=md5('page')::uuid::text and c->>'deadline'='2027-02-01' and c->>'priority'='urgent' and c->>'assignee'=auth.uid()::text)
   then raise exception 'Missing assignment or leaked roster: %',q;end if;
 begin perform public.set_team_work_plan(md5('Joined')::uuid,'page',md5('page')::uuid,null,null,'normal',1);
 raise exception 'Contributor assigned work';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$declare q jsonb:=public.my_team_queue();begin
 if exists(select from jsonb_array_elements(q) p where p->'cards'<>'[]' or p->'writers'<>'[]')
 or exists(select from public.my_project_design_queues() p,jsonb_array_elements(p.items) d where d->>'assignee' is distinct from auth.uid()::text)
 or not exists(select from jsonb_array_elements(q) p,jsonb_array_elements(p->'designs') d where d->>'id'=current_setting('fixture.source_task') and d->>'priority'='urgent')
 then raise exception 'Designer queue scope or priority incorrect: %',q;end if;
end;$$;
reset role;
select set_config('fixture.uid',md5('writer')::uuid::text,true);
set local role anka_design_only;
do $$begin if public.my_team_queue()<>'[]' then raise exception 'Revoked user received a queue';end if;end;$$;
reset role;

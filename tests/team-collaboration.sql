-- Model runner dependencies are isolated fakes. There is no network, spend or real user data here.
create table public.context_chat_organization_models(id uuid,model_id text,connector_connection_id uuid,organization_id uuid,revoked_at timestamptz);
create table public.integration_connections(id uuid,organization_id uuid,status text,provider text,archived_at timestamptz);
create table public.department_chat_conversations(id uuid,organization_id uuid,owner_id uuid,context_kind text,project_id uuid,shared_execution_only boolean);
create table public.department_chat_messages(id uuid,organization_id uuid,owner_id uuid,author_id uuid,role text,status text,body text,conversation_id uuid,in_reply_to_message_id uuid,ai_run_id uuid);
create function public.start_context_chat_human_message(uuid,uuid,uuid,text,uuid,text,uuid,text) returns jsonb
language plpgsql as $$
begin
 insert into public.department_chat_conversations values($1,$2,$3,$4,$5,false);
 insert into public.department_chat_messages values($7,$2,$3,$3,'user','completed',$8,$1,null,null);
 return jsonb_build_object('conversation',jsonb_build_object('id',$1),'message',jsonb_build_object('id',$7));
end;$$;
-- CHECKS
insert into public.integration_connections values(md5('connector')::uuid,md5('org')::uuid,'verified','openai',null);
insert into public.context_chat_organization_models values(md5('model')::uuid,'test-model',md5('connector')::uuid,md5('org')::uuid,null);
select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; req uuid:=gen_random_uuid();
 args jsonb:=jsonb_build_object('id',req,'body','Please check this','mention',md5('designer')::uuid);
 model jsonb; state jsonb; execution jsonb; begin
 perform set_config('request.path','/rpc/team_work_collaboration',true);perform public.hybrid_oauth_api_guard();
 perform public.team_work_collaboration(p,'page',s,'post',args);
 perform public.team_work_collaboration(p,'page',s,'post',args);
 begin perform public.team_work_collaboration(p,'page',s,'post',args||'{"body":"Different message"}');raise exception 'Conflicting replay';exception when unique_violation then null;end;
 state:=public.team_work_collaboration(p,'page',s);
 if jsonb_array_length(state->'thread')<>1 then raise exception 'Duplicate chat'; end if;
 begin perform public.team_work_collaboration(p,'project_task',md5('cal')::uuid,'post',jsonb_build_object('id',gen_random_uuid(),'body','reply','reply_to',req));raise exception 'Cross-card reply';exception when insufficient_privilege then null;end;
 model:=jsonb_build_object('id',gen_random_uuid(),'model',md5('model')::uuid,'body','Help write the page','stamp',state->'stamp');
 begin perform public.team_work_collaboration(p,'page',s,'prepare',model||'{"stamp":{}}');raise exception 'Stale model context';exception when serialization_failure then null;end;
 execution:=public.team_work_collaboration(p,'page',s,'prepare',model);
 if public.team_work_collaboration(p,'page',s,'prepare',model)->>'replay' is distinct from 'true' then raise exception 'Duplicate dispatch'; end if;
 if public.team_work_collaboration(p,'page',s,'execution',execution)->>'prompt' not like '%Homepage text%' then raise exception 'Missing work snapshot'; end if;
 perform set_config('fixture.question',execution::text,true);
 begin perform public.team_work_collaboration(p,'project_task',md5('cal')::uuid,'execution',execution);raise exception 'Cross-card execution';exception when insufficient_privilege then null;end;
 begin perform public.team_work_collaboration(md5('Future')::uuid,'page',s);raise exception 'Cross-project chat';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; t uuid:=current_setting('fixture.source_task')::uuid; state jsonb; begin
 perform set_config('request.path','/rpc/team_work_unread',true);perform public.hybrid_oauth_api_guard();
 if public.team_work_unread(p)#>>'{0,mentions}' is distinct from '1' then raise exception 'Mention absent'; end if;
 state:=public.team_work_collaboration(p,'design_assignment',t);
 if state#>>'{thread,0,body}' is distinct from 'Please check this' or state->'questions'<>'[]'::jsonb then raise exception 'Wrong shared or private scope';end if;
 begin perform public.team_work_collaboration(p,'page',s,'execution',current_setting('fixture.question')::jsonb);raise exception 'Other user got private AI prompt';exception when insufficient_privilege then null;end;
 perform public.team_work_collaboration(p,'page',s,'seen',state#>'{thread,0}');
 if public.team_work_unread(p)<>'[]'::jsonb then raise exception 'Unread retained';end if;
 perform public.team_work_collaboration(p,'page',s,'post',jsonb_build_object('id',gen_random_uuid(),'body','Checking now','reply_to',state#>'{thread,0,id}'));
end;$$;
reset role;
update public.tasks set assigned_to=null where id=current_setting('fixture.source_task')::uuid;
set local role anka_design_only;
do $$begin
 begin perform public.team_work_collaboration(md5('Joined')::uuid,'page',md5('page')::uuid);raise exception 'Unassigned design thread accessible';exception when insufficient_privilege then null;end;
end;$$;
reset role;
delete from private.project_work_roles where user_id=md5('both')::uuid;
select set_config('fixture.uid',md5('both')::uuid::text,true);
set local role anka_design_only;
do $$begin
 begin perform public.team_work_collaboration(md5('Joined')::uuid,'page',md5('page')::uuid,'recover',current_setting('fixture.question')::jsonb);raise exception 'Revocation failed';exception when insufficient_privilege then null;end;
end;$$;
reset role;

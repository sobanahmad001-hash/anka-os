import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const f=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert.equal(f.origin,'http://127.0.0.1:55621');
for(const id of [f.actor,f.project.organization_id,f.project.project_id,f.card])assert.match(id,/^[a-f0-9-]{36}$/);
assert.equal(execFileSync('wsl.exe',['-d','Anka-Ubuntu','--','docker','inspect','-f','{{index .Config.Labels "com.supabase.cli.project"}}','supabase_db_anka-hybrid-20261126'],{encoding:'utf8'}).trim(),'anka-hybrid-20261126');
const migration=readFileSync(new URL('../supabase/migrations/20261130154106_project_shared_chat_ai_execution.sql',import.meta.url),'utf8').replace(/commit;\s*$/,'');
const sql=migration+`
do $$ declare model uuid:=gen_random_uuid(); connection uuid:=gen_random_uuid(); request uuid:=gen_random_uuid(); first jsonb; second jsonb; checked jsonb; other_actor uuid; execution_chat uuid;
begin
 perform set_config('request.jwt.claim.sub','${f.actor}',true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 insert into public.integration_connections(id,organization_id,provider,display_name,status,created_by) values(connection,'${f.project.organization_id}','openai','Shared AI disposable fixture','verified','${f.actor}');
 insert into public.context_chat_organization_models(id,organization_id,connector_connection_id,model_id,verified_at,created_by) values(model,'${f.project.organization_id}',connection,'synthetic-offline',now(),'${f.actor}');
 first:=public.prepare_project_shared_ai('${f.project.organization_id}','${f.project.project_id}','project',request,'Summarize shared status',model);
 second:=public.prepare_project_shared_ai('${f.project.organization_id}','${f.project.project_id}','project',request,'Summarize shared status',model);
 if first<>second then raise exception 'Duplicate execution'; end if;
 checked:=public.read_project_shared_ai_execution('${f.project.organization_id}',(first->>'message_id')::uuid);
 if checked->>'prompt' not like '%Summarize shared status%' then raise exception 'Wrong prompt'; end if;
 if (select count(*) from private.project_shared_ai_executions where request_id=request)<>1 then raise exception 'Duplicate mapping'; end if;
 select conversation_id into execution_chat from private.project_shared_ai_executions where request_id=request;
 begin perform public.append_context_chat_human_message(execution_chat,'${f.project.organization_id}','${f.actor}',gen_random_uuid(),'Private text must not join this execution'); raise exception 'Extra history accepted'; exception when insufficient_privilege then null; end;
 begin perform public.prepare_project_shared_ai('${f.project.organization_id}','${f.project.project_id}','website',request,'Summarize shared status',model); raise exception 'Cross channel accepted'; exception when unique_violation then null; end;
 begin perform public.finish_project_shared_ai('${f.project.organization_id}','${f.project.project_id}','project',request); raise exception 'Unaudited reply accepted'; exception when sqlstate '55000' then null; end;
 select id into other_actor from auth.users where id<>'${f.actor}'::uuid limit 1;
 if other_actor is null then raise exception 'Second synthetic local actor required'; end if;
 insert into public.organization_memberships(organization_id,user_id,member_kind,role,status) values('${f.project.organization_id}',other_actor,'team','contributor','active')
 on conflict(organization_id,user_id) do update set role='contributor',member_kind='team',status='active';
 perform set_config('request.jwt.claim.sub',other_actor::text,true);
 perform private.work_asset_card('${f.project.organization_id}','${f.project.project_id}','engagement_work_item','${f.card}',false);
 begin perform private.work_asset_card('${f.project.organization_id}','${f.project.project_id}','engagement_work_item','${f.card}',true); raise exception 'Read-only card actor allowed write'; exception when insufficient_privilege then null; end;
 begin perform public.work_chat_wordpress_draft_scope('${f.project.organization_id}','${f.project.project_id}','engagement_work_item','${f.card}'); raise exception 'Read-only actor allowed draft scope'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','${f.actor}',true);
 update public.organization_memberships set status='revoked' where organization_id='${f.project.organization_id}' and user_id='${f.actor}';
 begin perform public.read_project_shared_ai_execution('${f.project.organization_id}',(first->>'message_id')::uuid); raise exception 'Revoked actor accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.read_project_shared_ai_execution('${f.project.organization_id}',(first->>'message_id')::uuid); raise exception 'Other user accepted'; exception when insufficient_privilege then null; end;
end $$;
rollback;
`;
console.log(execFileSync('wsl.exe',['-d','Anka-Ubuntu','--','docker','exec','-i','supabase_db_anka-hybrid-20261126','psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8'}));

begin;
set local lock_timeout='5s';
-- Authenticated Website research may return the full audited provider answer.
-- Other messages retain their original bound. Recovery uses the original reply ID.
alter table private.project_shared_chat_messages
 add constraint project_shared_chat_messages_scoped_body_check check (
 length(body) between 1 and
 case when channel='website' and role='assistant' and evidence->>'action'='ai_reply'
   and evidence->'input'->>'kind'='page_research' then 80000 else 8000 end
 ) not valid;
alter table private.project_shared_chat_messages validate constraint project_shared_chat_messages_scoped_body_check;
alter table private.project_shared_chat_messages drop constraint project_shared_chat_messages_body_check;
create or replace function public.finish_project_shared_ai(p_org uuid,p_project uuid,p_channel text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare execution private.project_shared_ai_executions; checked jsonb; answer public.department_chat_messages; result private.project_shared_chat_messages;
begin
 perform private.project_shared_chat_access(p_org,p_project,p_channel);
 select * into strict execution from private.project_shared_ai_executions where request_id=p_request;
 checked:=public.read_project_shared_ai_execution(p_org,execution.message_id);
 if checked->>'project_id'<>p_project::text or checked->>'channel'<>p_channel then raise insufficient_privilege; end if;
 answer:=public.append_context_chat_audited_reply(p_org,execution.message_id,auth.uid());
 if length(answer.body) > (case when p_channel='website' and execution.input->>'kind'='page_research' then 80000 else 8000 end) then raise exception 'Reply exceeds shared channel limit; original execution retained' using errcode='22023'; end if;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(execution.reply_id,p_org,p_project,p_channel,auth.uid(),answer.body,'assistant',jsonb_build_object('action','ai_reply','request_id',p_request,'ai_run_id',answer.ai_run_id,'input',execution.input,'design',(select context_manifest->'website_page_design' from public.ai_runs where id=answer.ai_run_id and organization_id=p_org),'research',(select context_manifest->'website_research' from public.ai_runs where id=answer.ai_run_id and organization_id=p_org)))
 on conflict(id) do nothing;
 select * into strict result from private.project_shared_chat_messages where id=execution.reply_id;
 return to_jsonb(result);
end; $$;
commit;

import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const database='supabase_db_anka-hybrid-20261126'
const run=(args,input)=>execFileSync('wsl.exe',['-d','Anka-Ubuntu','--','docker',...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim()
assert.equal(run(['inspect','-f','{{index .Config.Labels "com.supabase.cli.project"}}',database]),'anka-hybrid-20261126')
assert.match(run(['port',database]),/127\.0\.0\.1:55622/)
const migration=readFileSync(new URL('../supabase/migrations/20261130150000_project_shared_chat_channels.sql',import.meta.url),'utf8').replace(/commit;\s*$/,'')
const draftMigration=readFileSync(new URL('../supabase/migrations/20261130160000_work_chat_disposable_draft_scope.sql',import.meta.url),'utf8').replace(/^begin;\s*/,'').replace(/commit;\s*$/,'')
const checks=`
do $$
declare p uuid; o uuid; actor uuid; request uuid:=gen_random_uuid(); first jsonb; second jsonb; page jsonb;
begin
 select project.id,project.organization_id,member.user_id into p,o,actor
 from public.projects project join public.organization_memberships member on member.organization_id=project.organization_id
 join public.organizations org on org.id=project.organization_id
 where project.archived_at is null and member.status='active' and member.member_kind='team' and org.status='active' limit 1;
 if actor is null then raise exception 'Local active fixture required'; end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 first:=public.send_project_shared_chat(o,p,'website',request,'Synthetic local message');
 second:=public.send_project_shared_chat(o,p,'website',request,'Synthetic local message');
 if first<>second then raise exception 'Retry changed receipt'; end if;
 if (select count(*) from private.project_shared_chat_messages where id=request)<>1 then raise exception 'Duplicate message'; end if;
 page:=public.read_project_shared_chat(o,p,'website');
 if jsonb_array_length(page->'messages')<>1 then raise exception 'Shared message missing'; end if;
 if jsonb_array_length(public.read_project_shared_chat(o,p,'branding')->'messages')<>0 then raise exception 'Channel leak'; end if;
 first:=public.answer_project_shared_chat_status(o,p,'website',gen_random_uuid());
 if first->>'role'<>'assistant' or first->'evidence'->>'snapshot_sha256' is null then raise exception 'Missing grounded answer'; end if;
 second:=public.answer_project_shared_chat_status(o,p,'marketing',gen_random_uuid());
 if first->'evidence'->>'snapshot_sha256'<>second->'evidence'->>'snapshot_sha256' then raise exception 'Cross-channel project state diverged'; end if;
 begin perform public.send_project_shared_chat(o,p,'website',request,'Changed payload'); raise exception 'Conflict accepted';
 exception when unique_violation then null; end;
 begin perform public.read_project_shared_chat(gen_random_uuid(),p,'website'); raise exception 'Organization mismatch accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.read_project_shared_chat(o,gen_random_uuid(),'website'); raise exception 'Project mismatch accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.read_project_shared_chat(o,p,'website'); raise exception 'Nonmember accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.send_project_shared_chat(o,p,'website',request,'Synthetic local message'); raise exception 'Nonmember recovered receipt';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 update public.organization_memberships set status='revoked' where organization_id=o and user_id=actor;
 begin perform public.read_project_shared_chat(o,p,'website'); raise exception 'Revoked membership accepted';
 exception when insufficient_privilege then null; end;
end; $$;
do $$
declare p uuid; o uuid; actor uuid; card uuid; target uuid; result jsonb; version_id uuid:=gen_random_uuid(); before_status jsonb; after_status jsonb; cross_status jsonb;
begin
 select w.project_id,w.organization_id,m.user_id,w.id into p,o,actor,card
 from public.work_items w join public.projects p on p.id=w.project_id and p.archived_at is null
 join public.organization_memberships m on m.organization_id=w.organization_id
 where w.deleted_at is null and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin') limit 1;
 if actor is null then raise exception 'Disposable local Work/admin fixture required'; end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 begin perform public.work_chat_wordpress_draft_scope(o,p,'engagement_work_item',card); raise exception 'Missing grant accepted';
 exception when insufficient_privilege then null; end;
 insert into private.work_chat_disposable_targets(organization_id,project_id,card_kind,card_id,user_id,site_id,base_url,verified_by,expires_at)
 values(o,p,'engagement_work_item',card,actor,gen_random_uuid(),'https://disposable.example.test',actor,now()+interval '1 day') returning id into target;
 result:=public.work_chat_wordpress_draft_scope(o,p,'engagement_work_item',card);
 if result->>'target_environment'<>'disposable' or result->>'target_id'<>target::text then raise exception 'Wrong disposable target'; end if;
 before_status:=public.answer_project_shared_chat_status(o,p,'website',gen_random_uuid());
 perform public.save_hybrid_work_draft(o,p,'engagement_work_item',card,version_id,null,'Disposable status fixture','Verified local fixture only');
 perform public.save_hybrid_work_draft(o,p,'engagement_work_item',card,version_id,null,'Disposable status fixture','Verified local fixture only');
 if (select count(*) from private.work_content_versions where id=version_id)<>1 then raise exception 'Duplicate Work version'; end if;
 after_status:=public.answer_project_shared_chat_status(o,p,'website',gen_random_uuid());
 cross_status:=public.answer_project_shared_chat_status(o,p,'marketing',gen_random_uuid());
 if before_status->'evidence'->>'snapshot_sha256'=after_status->'evidence'->>'snapshot_sha256' then raise exception 'Saved revision invisible'; end if;
 if after_status->'evidence'->>'snapshot_sha256'<>cross_status->'evidence'->>'snapshot_sha256' then raise exception 'Cross-chat revision mismatch'; end if;
 if not (after_status->'evidence'->'records' @> jsonb_build_array(jsonb_build_object('id',card,'content_versions',jsonb_build_array(jsonb_build_object('id',version_id))))) then raise exception 'Exact saved Work version missing'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','client_id',gen_random_uuid())::text,true);
 begin perform public.work_chat_wordpress_draft_scope(o,p,'engagement_work_item',card); raise exception 'OAuth token accepted at browser scope';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 update private.work_chat_disposable_targets set revoked_at=now() where id=target;
 begin perform public.work_chat_wordpress_draft_scope(o,p,'engagement_work_item',card); raise exception 'Revoked draft target accepted';
 exception when insufficient_privilege then null; end;
end; $$;
rollback;
`
run(['exec','-i',database,'psql','-Xq','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],migration+draftMigration+checks)
console.log('PASS: local SQL migration, same-request uniqueness, channel/organization/project isolation, nonmember and revoked access; all changes rolled back.')

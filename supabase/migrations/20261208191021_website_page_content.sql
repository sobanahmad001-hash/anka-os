begin;
set local lock_timeout='5s';
-- Reuse immutable Work drafts and shared approval receipts; no content migration.
create function public.website_page_content_state(p_org uuid,p_project uuid,p_page uuid,p_version uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare approvals jsonb;
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.work_asset_card(p_org,p_project,'page',p_page,false);
 select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) into approvals from (
 select distinct on(v.id) v.id as version_id,v.title,v.version,m.id as approval_id,m.created_at as approved_at
 from private.work_content_versions v join private.work_asset_pins pin on pin.project_id=v.project_id and pin.asset_kind='content' and pin.asset_id=v.id and pin.card_kind='page' and pin.card_id=p_page
 join private.project_shared_chat_messages m on m.project_id=v.project_id and m.organization_id=p_org and m.channel='website' and m.role='user' and m.evidence->>'action'='website_content_approval' and m.evidence->>'page_id'=p_page::text and m.evidence->>'version_id'=v.id::text
 and m.evidence->>'checksum'=encode(extensions.digest(v.body,'sha256'),'hex')
 where v.project_id=p_project order by v.id,m.created_at desc,m.id desc
 )a;
 return jsonb_build_object('approved',approvals,'selected_approval',(select a from jsonb_array_elements(approvals)a where a->>'version_id'=p_version::text),'can_approve',exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid()));
end;$$;
create function public.approve_website_page_content(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v private.work_content_versions; receipt private.project_shared_chat_messages; payload jsonb;
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_write_authorized(p_org,p_project);
 perform private.work_asset_card(p_org,p_project,'page',p_page,true);
 if auth.uid() is null or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid()) then raise insufficient_privilege; end if;
 if p_request is null then raise exception 'Original request required'; end if;
 select * into strict v from private.work_content_versions where id=p_version and project_id=p_project;
 if not exists(select from private.work_asset_pins where project_id=p_project and card_kind='page' and card_id=p_page and asset_kind='content' and asset_id=p_version) then raise exception 'Select a draft attached to this page'; end if;
 payload:=jsonb_build_object('action','website_content_approval','page_id',p_page,'version_id',p_version,'checksum',encode(extensions.digest(v.body,'sha256'),'hex'),'title',v.title);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,824));
 select * into receipt from private.project_shared_chat_messages where id=p_request;
 if found then
  if receipt.organization_id<>p_org or receipt.project_id<>p_project or receipt.author_id<>auth.uid() or receipt.evidence is distinct from payload then raise exception 'Original approval request differs'; end if;
  return to_jsonb(receipt);
 end if;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(p_request,p_org,p_project,'website',auth.uid(),'Owner approved exact page Content version '||p_version::text||' for Page design. No publication approval.','user',payload) returning * into receipt;
 return to_jsonb(receipt);
end;$$;
alter function private.website_page_design_binding(uuid,uuid,jsonb) rename to website_page_design_binding_before_content;
create function private.website_page_design_binding(p_org uuid,p_project uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare binding jsonb; v private.work_content_versions; approval jsonb; selected uuid; clean jsonb:=p_input-'content_version_id'; base private.project_shared_chat_messages;
begin
 if p_input ? 'base_version_id' then
  select * into base from private.project_shared_chat_messages where id=(p_input->>'base_version_id')::uuid and project_id=p_project and organization_id=p_org;
  if base.evidence->'design'->'sources'->'content'->>'version_id' is distinct from p_input->>'content_version_id' then raise exception 'Keep the original exact Content source when refining this design'; end if;
 end if;
 -- The existing validator still checks project/page, revision, card, board and research.
 binding:=private.website_page_design_binding_before_content(p_org,p_project,clean);
 selected:=nullif(p_input->>'content_version_id','')::uuid;
 if selected is null then return binding; end if;
 approval:=(public.website_page_content_state(p_org,p_project,(p_input->>'page_id')::uuid,selected))->'selected_approval';
 if approval is null or approval='null'::jsonb then raise exception 'Exact approved page Content required'; end if;
 select * into strict v from private.work_content_versions where id=selected and project_id=p_project;
 if length(v.body)>12000 then raise exception 'Approved copy exceeds the design input limit. Create and approve a shorter page draft; no text was truncated.'; end if;
 binding:=jsonb_set(binding,'{sources,content}',jsonb_build_object('version_id',v.id,'approval_id',approval->>'approval_id','checksum',encode(extensions.digest(v.body,'sha256'),'hex')));
 return binding||jsonb_build_object('approved_content',jsonb_build_object('title',v.title,'body',v.body));
end;$$;
revoke all on function public.website_page_content_state(uuid,uuid,uuid,uuid),public.approve_website_page_content(uuid,uuid,uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.website_page_content_state(uuid,uuid,uuid,uuid),public.approve_website_page_content(uuid,uuid,uuid,uuid,uuid) to authenticated;
revoke all on function private.website_page_design_binding(uuid,uuid,jsonb),private.website_page_design_binding_before_content(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- Existing base-version equality compares the original brand/research references.
-- Content is validated separately by this wrapper, including on later visual edits.
do $patch$
declare definition text;
begin
 definition:=pg_get_functiondef('private.website_page_design_binding_workspace(uuid,uuid,jsonb)'::regprocedure);
 if position('source->''design''->''sources'' is distinct from binding->''sources''' in definition)=0 then raise exception 'Expected design source comparison unavailable'; end if;
 definition:=replace(definition,'source->''design''->''sources'' is distinct from binding->''sources''','(source->''design''->''sources'' - ''content'') is distinct from binding->''sources''');
 execute definition;
end;$patch$;

notify pgrst,'reload schema';
commit;

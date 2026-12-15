-- Additional dependencies of the approval functions in our disposable project fixture.
create role service_role;
alter table public.deliverable_versions add internal_reviewer_id uuid, add internal_reviewed_at timestamptz;
create table public.approvals (
  organization_id uuid, project_id uuid, deliverable_id uuid, deliverable_version_id uuid,
  approval_type text, decision text, rationale text, checklist_result jsonb, decided_by uuid
);
alter table private.project_shared_chat_messages
  add organization_id uuid, add channel text, add role text, add author_id uuid, add body text;
create function private.project_shared_chat_access(uuid,uuid,text) returns void language sql as $$select null::void$$;
create function private.website_write_authorized(uuid,uuid) returns void language sql as $$select null::void$$;

-- Simulate a validated website source. Network/provider binding is checked separately.
create function private.website_figma_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.project_shared_chat_messages;
begin
 select * into strict source from private.project_shared_chat_messages
 where id=p_version and organization_id=p_org and project_id=p_project and channel='website'
   and evidence->>'action'='website_figma_build' and evidence->>'page_id'=p_page::text;
 return to_jsonb(source);
exception when no_data_found then raise insufficient_privilege;
end;$$;

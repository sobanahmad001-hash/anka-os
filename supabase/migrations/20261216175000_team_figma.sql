begin;
set local lock_timeout='5s';

-- Recheck at persistence and before draft or release. Reopening a historical
-- receipt remains possible without granting permission to execute it again.
create function private.verify_team_figma_source(p_project uuid,p_page uuid,p_source jsonb)
returns void language plpgsql set search_path='' as $$
declare brief private.project_work_briefs; design jsonb;
begin
 select * into brief from private.project_work_briefs
 where project_id=p_project and source_kind='page' and source_id=p_page for share;
 if not found then return; end if;
 if brief.copy_approved_version is distinct from brief.version_id
   or brief.version_id::text is distinct from p_source#>>'{content,version_id}'
   or not exists(select from private.work_content_versions v where v.project_id=p_project and v.id=brief.version_id
     and encode(extensions.digest(v.body,'sha256'),'hex')=p_source#>>'{content,checksum}') then
    raise exception 'The approved page copy changed. Reopen the team handoff.' using errcode='40001';
 end if;
 design:=private.team_figma_selection(brief);
 if design is not null and (
     design->>'status' is distinct from 'approved' or
     design->>'version_id' is distinct from p_source#>>'{content,design_version_id}' or
     design->>'file_key' is distinct from p_source->>'file_key' or
     design->>'desktop_id' is distinct from p_source->>'desktop_id' or
     design->>'mobile_id' is distinct from p_source->>'mobile_id') then
   raise exception 'The selected frames do not match the approved design. Reopen the team handoff.' using errcode='40001';
 end if;
end;$$;
revoke all on function private.verify_team_figma_source(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

create function private.check_team_figma_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform private.verify_team_figma_source(new.project_id,(new.evidence->>'page_id')::uuid,new.evidence#>'{build,source}');
 return new;
end;$$;
revoke all on function private.check_team_figma_insert() from public,anon,authenticated,anka_design_only,service_role;
create trigger check_team_figma_insert before insert on private.project_shared_chat_messages
 for each row when (new.channel='website' and new.evidence->>'action'='website_figma_build')
 execute function private.check_team_figma_insert();

alter function private.website_figma_source(uuid,uuid,uuid,uuid) rename to website_figma_bound_source;
revoke all on function private.website_figma_bound_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
create function private.website_figma_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb;
begin
 source:=private.website_figma_bound_source(p_org,p_project,p_page,p_version);
 perform private.verify_team_figma_source(p_project,p_page,source#>'{evidence,build,source}');
 return source;
end;$$;
revoke all on function private.website_figma_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
commit;

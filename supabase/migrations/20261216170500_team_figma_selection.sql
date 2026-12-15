-- Resolve only the reviewed page assignment, never a designer's latest draft.
create function private.team_figma_selection(brief private.project_work_briefs)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  design uuid;
  desktop text[];
  mobile text[];
  pattern constant text:='^https://(www[.])?figma[.]com/(design|file|proto)/([a-zA-Z0-9]+)(/[^?#[:space:]]*)?[?]([^#[:space:]]*&)?node-id=([0-9]+)(:|-|%3[Aa])([0-9]+)(&[^#[:space:]]*)?(#[^[:space:]]*)?$';
begin
  if brief.version_id is null or brief.source_kind<>'page' or not coalesce((brief.detail->>'needs_design')::boolean,false) then
    return null;
  end if;
  design:=(to_jsonb(brief)->>'approved_design_version')::uuid;
  if brief.approved_version is distinct from brief.version_id or design is null then
    return jsonb_build_object('status','pending');
  end if;
  select regexp_match(fp.desktop_url,pattern),regexp_match(fp.mobile_url,pattern)
    into desktop,mobile
    from private.design_assignment_sources s
    join private.design_card_versions d on d.project_id=s.project_id and d.card_kind='project_task' and d.card_id=s.task_id
    join private.project_team_design_inputs i on i.design_version=d.version_id and i.copy_version=brief.version_id
    join private.design_page_frame_pairs fp on fp.version_id=d.version_id
    where s.project_id=brief.project_id and s.source_kind='page' and s.source_id=brief.source_id and d.version_id=design;
  if desktop is null or mobile is null or desktop[3]<>mobile[3] or (desktop[6],desktop[8])=(mobile[6],mobile[8]) then
    return jsonb_build_object('status','frames_required');
  end if;
  return jsonb_build_object('status','approved','version_id',design,'file_key',desktop[3],
    'desktop_id',desktop[6]||':'||desktop[8],'mobile_id',mobile[6]||':'||mobile[8]);
end;$$;
revoke all on function private.team_figma_selection(private.project_work_briefs) from public,anon,authenticated,anka_design_only;

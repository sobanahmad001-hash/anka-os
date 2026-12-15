-- Extend the existing scoped RPC without a new endpoint, policy, grant, or write.
-- Keep the team_threads lookup as the sole resolver of source and assignment IDs.
-- The digest is for 20261216172000_team_collaboration.sql. Fail closed on
-- divergent versions, so permissions or intervening changes cannot be lost.
do $migration$
declare
  rpc constant regprocedure := 'public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure;
  signature constant text := 'a2e9ee70c9ef72b692b00e453243345f';
  anchor constant text := '  if p_action=''seen'' then';
  definition text;
  extension_sql constant text := $history$
  if p_action='history' then
    -- Bound the payload. The caller cannot choose a document, file or version.
    -- The current version and submitted versions are visible to editors.
    -- Earlier unsent drafts remain private to the author.
    writing := '[]'::jsonb;
    if item.can_write_copy then
      select coalesce(jsonb_agg(to_jsonb(h) order by h.number desc),'[]'::jsonb) into writing
      from (
        select v.id, v.version as number, v.body as copy, v.created_at
        from private.project_work_briefs b
        join private.work_content_versions head on head.project_id=b.project_id and head.id=b.version_id
        join private.work_content_versions v on v.project_id=head.project_id and v.document_id=head.document_id
        where b.project_id=p_project and b.source_kind=item.kind and b.source_id=item.id
          and v.version<=head.version
          and (v.id=head.id or v.author=actor or exists(
            select from private.team_activity a where a.project_id=p_project and a.kind=item.kind
              and a.source_id=item.id and a.action='copy_submitted' and a.version_number=v.version
          ) or exists(
            select from private.team_review_events e where e.project_id=p_project and e.source_kind=item.kind
              and e.source_id=item.id and e.copy_version=v.id
          ))
        order by v.version desc limit 5
      ) h;
    end if;

    -- A designer must still hold this exact assignment. Managers can only
    -- inspect submitted designs on linked work, using the existing file policy.
    creative := '[]'::jsonb;
    if (item.manager and item.task is not null and exists(
          select from private.design_assignment_sources s where s.project_id=p_project
            and s.source_kind=item.kind and s.source_id=item.id and s.task_id=item.task
        )) or (auth.role()='anka_design_only' and exists(
          select from private.design_card_assignment(p_project,
            case when item.kind='work_item' then 'work_item' else 'project_task' end,
            case when item.kind='work_item' then item.id else item.task end)
        )) then
      select coalesce(jsonb_agg(to_jsonb(h) order by h.number desc),'[]'::jsonb) into creative
      from (
        select v.id,v.version_number as number,v.review_status as status,v.created_at,v.change_summary as note,
          v.preview_metadata->>'preview_url' as figma,fp.desktop_url as desktop,fp.mobile_url as mobile,
          i.copy_version as copy,f.file_name as filename,
          case when private.team_file_read(f.storage_path)
            or (auth.role()='anka_design_only' and private.design_card_file_allowed(f.storage_path,false))
            then f.storage_path end as file_path
        from private.design_card_versions d
        join public.deliverable_versions v on v.project_id=d.project_id and v.id=d.version_id
        left join private.project_team_design_inputs i on i.design_version=v.id
        left join private.design_page_frame_pairs fp on fp.version_id=v.id
        left join public.files f on f.id=v.file_id and f.project_id=d.project_id and f.archived_at is null
          and f.storage_bucket='work-card-files'
        where d.project_id=p_project and ((d.card_kind='project_task' and d.card_id=item.task)
          or (item.kind='work_item' and d.card_kind='work_item' and d.card_id=item.id))
          and (v.review_status<>'in_production' or d.author_id=actor)
        order by v.version_number desc limit 10
      ) h;
    end if;
    return jsonb_build_object('copies',writing,'designs',creative);
  end if;

$history$;
begin
  select pg_get_functiondef(p.oid) into strict definition from pg_proc p
    where p.oid=rpc and p.prosecdef and md5(p.prosrc)=signature;
  if position(anchor in definition)=0 then raise exception 'Missing team work authorization anchor'; end if;
  execute replace(definition,anchor,extension_sql||anchor);
end;
$migration$;

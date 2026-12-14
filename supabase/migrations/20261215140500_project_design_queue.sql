-- Project grants are individual rows. Creating another project never adds a grant.
create table private.project_design_queue_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (user_id, project_id)
);
alter table private.project_design_queue_members enable row level security;
revoke all on private.project_design_queue_members from public, anon, authenticated;

-- This endpoint returns only fields displayed in the Design workspace.
-- It confers no ability to read a project, manage assignees, approve, or publish.
create function public.my_project_design_queues()
returns table(project_id uuid, project_name text, items jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name::text, coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', q.kind, 'id', q.id, 'title', q.title, 'status', q.status,
      'due', q.due, 'assignee', q.assignee, 'brief', q.brief)
      order by q.due nulls last, q.title, q.kind, q.id)
    from (
      select 'work_item' as kind, w.id, w.title, w.status::text,
             w.due_date::date as due, w.assignee_id as assignee, w.description as brief
      from public.work_items w
      where w.organization_id=p.organization_id and w.project_id=p.id
        and w.department_id='design' and w.deleted_at is null
      union all
      select 'project_task', t.id, t.title, t.status::text,
             t.due_date::date, t.assigned_to, t.description
      from public.tasks t
      where t.organization_id=p.organization_id and t.project_id=p.id
        and t.department_id='design' and t.archived_at is null
    ) q
  ), '[]'::jsonb)
  from private.project_design_queue_members g
  join public.projects p on p.id=g.project_id and p.archived_at is null
  join public.organizations o on o.id=p.organization_id and o.status='active'
  join public.organization_memberships m on m.organization_id=p.organization_id
    and m.user_id=g.user_id and m.status='active' and m.member_kind='team'
    and m.department_id='design' and m.role='contributor'
  where g.user_id=(select auth.uid())
  order by p.name,p.id
$$;
revoke all on function public.my_project_design_queues() from public, anon, authenticated;
create role anka_design_only nologin noinherit;
grant anka_design_only to authenticator;
grant usage on schema public to anka_design_only;
grant execute on function public.my_project_design_queues(),public.hybrid_oauth_api_guard() to anka_design_only;

-- Check the current account for an older session that still carries the
-- ordinary role. Its next refresh can issue a fully restricted token.
create or replace function public.hybrid_oauth_api_guard() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role()='anka_design_only' then
    if auth.jwt()->>'client_id' is not null or
       current_setting('request.path',true) is distinct from '/rpc/my_project_design_queues' then
      raise insufficient_privilege;
    end if;
  elsif auth.uid() is not null and exists(
    select 1 from auth.users u where u.id=auth.uid() and u.raw_app_meta_data->>'workspace_scope'='design'
  ) then
    raise exception 'Refresh your design workspace session' using errcode='42501';
  elsif auth.jwt()->>'client_id' is not null or auth.role()='hybrid_mcp' then
    if auth.role()<>'hybrid_mcp' or coalesce(current_setting('request.path',true),'') not in
      ('/rpc/hybrid_mcp_context','/rpc/save_hybrid_work_draft','/rpc/hybrid_wordpress_draft_scope') then
      raise insufficient_privilege;
    end if;
  end if;
end;
$$;

-- Preserve the original OAuth/Sales implementation and its ACL when adding the
-- designer branch. The existing hook name is configured in the Auth dashboard.
alter function public.hybrid_oauth_token_hook(jsonb) rename to hybrid_oauth_token_hook_before_design;
create function public.hybrid_oauth_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if event#>>'{claims,app_metadata,workspace_scope}'='design' then
    if coalesce(event->>'client_id',event#>>'{claims,client_id}') is not null then
      raise insufficient_privilege;
    end if;
    return jsonb_set(event,'{claims,role}',to_jsonb('anka_design_only'::text));
  end if;
  return public.hybrid_oauth_token_hook_before_design(event);
end;
$$;
revoke all on function public.hybrid_oauth_token_hook(jsonb) from public,anon,authenticated;
grant execute on function public.hybrid_oauth_token_hook(jsonb) to supabase_auth_admin;
notify pgrst,'reload schema';

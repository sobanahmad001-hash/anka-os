begin;
set local lock_timeout='5s';
-- Reconcile by the existing non-SEO link only. Keep the native item for its
-- history, drafts and assets. Do not hide independent tasks with similar titles.
alter function private.sphere_unmapped(uuid,uuid,jsonb) rename to delivery_unmapped;
create function private.sphere_unmapped(p_project uuid,p_org uuid,p_cards jsonb)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(x order by n),'[]') from jsonb_array_elements(private.delivery_unmapped(p_project,p_org,p_cards)) with ordinality a(x,n)
 where not exists(select from private.website_page_work_links l where l.project_id=p_project and l.kind=x->>'kind'
  and l.work_id=(x->>'id')::uuid and not l.seo and exists(select from jsonb_array_elements(p_cards) c where c->>'kind'='page'
    and c->>'id'=l.page_id::text and c->>'item_type'='page'))
$$;
revoke all on function private.sphere_unmapped(uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;
create function public.sphere_page_progress(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid;
begin
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 if auth.role() is distinct from 'authenticated' or private.can_access_project(p_project) is not true or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 perform private.website_read_authorized(o,p_project);
 return (select coalesce(jsonb_object_agg(l.kind||':'||l.work_id,jsonb_build_object('id',l.page_id,'owner',coalesce(w.assignee,n.actor),
  'status',case when s.stage='verified' then 'done' when s.stage in ('hold','reconcile','stale') then 'blocked' when w.assignee is not null then 'in_progress' end)),'{}')
 from private.website_page_work_links l
 left join private.team_work_plan w on w.project_id=p_project and w.source_kind='page' and w.source_id=l.page_id
 cross join lateral (select private.sphere_execution_state(p_project,'page',l.page_id) stage) s
 cross join lateral (select private.sphere_next_owner(p_project,'page',l.page_id) actor) n
 where l.project_id=p_project and not l.seo);
end;$$;
revoke all on function public.sphere_page_progress(uuid) from public,anon,anka_design_only,service_role;
grant execute on function public.sphere_page_progress(uuid) to authenticated;
notify pgrst,'reload schema';
commit;

-- Manager-only projection. No queue rebuild, staffing changes or staff access grants.
create function public.sphere_work_routing(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o uuid; a uuid=auth.uid(); result jsonb;
begin
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 if a is null or auth.jwt()->>'client_id' is not null or not coalesce(
  (auth.role()='authenticated' and private.delivery_manager(o,p_project,a))
  or (auth.role()='anka_design_only' and private.bound_marketing_manager(o,p_project,a)), false)
 then raise insufficient_privilege;end if;
 with sources as materialized (
   select distinct s.kind,s.id,s.label from private.project_work_sources(o,p_project,true,true) s
 ), routed as materialized (
   select s.*,coalesce(t.due,w.due_date,k.due_date) deadline,
    case when t.assignee is not null then 'Work plan'
         when w.assignee_id is not null or k.assigned_to is not null then 'Direct assignment'
         else 'No named writer' end as origin,
    coalesce(t.assignee,w.assignee_id,k.assigned_to) writer,
    private.sphere_blocker(p_project,s.kind,s.id)->>'title' blocker,
    case when t.source_id is not null or b.source_id is not null then private.sphere_next_owner(p_project,s.kind,s.id) end effective,
    h.recipient, h.id is not null as pending
   from sources s
   left join private.team_work_plan t on t.project_id=p_project and t.source_kind=s.kind and t.source_id=s.id
   left join private.project_work_briefs b on b.project_id=p_project and b.source_kind=s.kind and b.source_id=s.id
   left join public.work_items w on s.kind='engagement_work_item' and w.project_id=p_project and w.id=s.id and w.organization_id=o and w.deleted_at is null
   left join public.tasks k on s.kind='project_task' and k.project_id=p_project and k.id=s.id and k.organization_id=o and k.archived_at is null
   left join lateral (select id,recipient from private.sphere_handoffs h where h.project_id=p_project and h.kind=s.kind and h.source_id=s.id and h.retired_at is null and h.resolved_at is null order by h.created_at desc limit 1) h on true
   where coalesce(w.status::text,k.status::text,'') not in ('done','completed','cancelled','archived')
     and (b.approved_version is null or private.sphere_execution_state(p_project,s.kind,s.id) is distinct from 'verified')
 )
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'id',r.id,'title',r.label,'due',r.deadline,
    'origin',r.origin,'writer',f.full_name,'blocker',r.blocker,'next',n.full_name,'pending',r.pending,
    'outdated',r.pending and r.effective is distinct from r.recipient,'late',coalesce(r.deadline<current_date,false))
   order by r.deadline nulls last,r.kind,r.id),'[]') into result
 from routed r left join public.profiles f on f.id=r.writer left join public.profiles n on n.id=r.effective;
 return result;
end $$;
revoke all on function public.sphere_work_routing(uuid) from public,anon;
grant execute on function public.sphere_work_routing(uuid) to authenticated,anka_design_only;

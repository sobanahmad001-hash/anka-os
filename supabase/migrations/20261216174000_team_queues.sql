begin;
set local lock_timeout='5s';

-- An editorial deadline is independent of the scheduled publication date.
alter table private.team_work_plan add column revision integer not null default 1;

create function private.team_copy_owners(p_org uuid,p_project uuid)
returns table(id uuid,name text) language sql stable set search_path='' as $$
  select r.user_id,coalesce(nullif(trim(f.full_name),''),u.email)::text
  from private.project_work_roles r
  join public.organization_memberships m on m.organization_id=p_org and m.user_id=r.user_id
    and m.status='active' and m.member_kind='team' and m.role='contributor'
  join auth.users u on u.id=r.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
  left join public.profiles f on f.id=r.user_id
  where r.project_id=p_project and r.lane='content'
$$;
revoke all on function private.team_copy_owners(uuid,uuid) from public,anon,authenticated,anka_design_only;

create function public.set_team_work_plan(p_project uuid,p_kind text,p_source uuid,p_assignee uuid,
 p_due date,p_priority text,p_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare org uuid; saved integer;
begin
  if auth.role() is distinct from 'anka_design_only' or auth.uid() is null or auth.jwt()->>'client_id' is not null
    or not exists(select from public.my_project_work_roles() r where r.project_id=p_project and 'manager'=any(r.lanes))
    then raise insufficient_privilege; end if;
  select organization_id into strict org from public.projects where id=p_project and archived_at is null;
  if p_priority is null or p_priority not in ('normal','high','urgent') or p_revision is null or p_revision<0
    or not exists(select from private.project_work_sources(org,p_project,true,true) s where s.id=p_source and s.kind=p_kind)
    or (p_assignee is not null and not exists(select from private.team_copy_owners(org,p_project) where id=p_assignee))
    then raise exception 'Reopen the work and select a current writer and priority.' using errcode='22023'; end if;
  if p_revision=0 then
    insert into private.team_work_plan(project_id,source_kind,source_id,assignee,due,priority)
    values(p_project,p_kind,p_source,p_assignee,p_due,p_priority)
    on conflict do nothing returning revision into saved;
  else
    update private.team_work_plan set assignee=p_assignee,due=p_due,priority=p_priority,revision=revision+1
    where project_id=p_project and source_kind=p_kind and source_id=p_source and revision=p_revision
    returning revision into saved;
  end if;
  if saved is null then raise exception 'A teammate changed this plan. Refresh and review their changes.' using errcode='40001'; end if;
  update private.project_work_briefs b set change_assignee=coalesce(p_assignee,v.author)
   from private.work_content_versions v where b.version_id=v.id and b.project_id=p_project
   and b.source_kind=p_kind and b.source_id=p_source and b.change_target='copy';
  return saved;
end;$$;
revoke all on function public.set_team_work_plan(uuid,text,uuid,uuid,date,text,integer) from public,anon,authenticated;
grant execute on function public.set_team_work_plan(uuid,text,uuid,uuid,date,text,integer) to anka_design_only;

-- Restrict the original endpoint too. Project membership alone does not grant a teammate's brief.
create or replace function public.my_project_design_queues()
returns table(project_id uuid,project_name text,items jsonb)
language sql stable security definer set search_path='' as $$
  select r.project_id,r.project_name,coalesce((
    select jsonb_agg(to_jsonb(q) || jsonb_build_object(
      'priority',a.priority,'deadline',a.due,'design_number',v.version_number,'design_status',v.review_status,
      'source_kind',s.source_kind,'source_id',s.source_id,
      'copy_number',case when b.ready then c.version end,
      'approved',coalesce(b.approved_version=b.version_id,false),
      'changes',case when b.change_target='design' then b.change_reason end)
      order by q.due nulls last,q.title,q.kind,q.id)
    from (
      select 'work_item' as kind,w.id,w.title,w.status::text,w.due_date::date as due,
             w.assignee_id as assignee,w.description as brief
      from public.work_items w where w.organization_id=p.organization_id and w.project_id=p.id
        and w.department_id='design' and w.deleted_at is null and w.assignee_id=auth.uid()
      union all
      select 'project_task',t.id,t.title,t.status::text,t.due_date::date,t.assigned_to,t.description
      from public.tasks t where t.organization_id=p.organization_id and t.project_id=p.id
        and t.department_id='design' and t.archived_at is null and t.assigned_to=auth.uid()
    ) q
    left join private.design_assignment_sources s on s.project_id=p.id and q.kind='project_task' and s.task_id=q.id
    left join private.team_work_plan a using(project_id,source_kind,source_id)
    left join private.project_work_briefs b using(project_id,source_kind,source_id)
    left join private.work_content_versions c on c.id=b.version_id and c.project_id=p.id
    left join lateral (
      select d.version_number,d.review_status from private.design_card_versions x
      join public.deliverable_versions d on d.project_id=p.id and d.id=x.version_id
      where x.project_id=p.id and x.card_kind=q.kind and x.card_id=q.id
      order by d.version_number desc limit 1
    ) v on true
  ),'[]'::jsonb)
  from public.my_project_work_roles() r join public.projects p on p.id=r.project_id
  where 'design'=any(r.lanes)
$$;

-- Always derive the actor and full project list from active grants. No arbitrary project id input.
create function public.my_team_queue() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:='[]'; r record; cards jsonb; writers jsonb; designs jsonb;
begin
  if auth.role() is distinct from 'anka_design_only' or auth.uid() is null
    or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
  select coalesce(jsonb_object_agg(project_id,items),'{}') into designs from public.my_project_design_queues();
  for r in select g.*,p.organization_id as org from public.my_project_work_roles() g
    join public.projects p on p.id=g.project_id order by g.project_name,g.project_id
  loop
    writers:='[]'; cards:='[]';
    if 'manager'=any(r.lanes) then
      select coalesce(jsonb_agg(to_jsonb(w) order by w.name,w.id),'[]') into writers
      from private.team_copy_owners(r.org,r.project_id) w;
    end if;
    if r.lanes && array['content','marketing'] then
      select coalesce(jsonb_agg(jsonb_build_object(
        'kind',s.kind,'id',s.id,'title',s.label,
        'assignee',writer.id,'owner_name',writer.name,'writer_removed',a.assignee is not null and writer.id is null,
        'deadline',a.due,'priority',a.priority,'revision',coalesce(a.revision,0),
        'calendar_date',coalesce(t.due_date,w.due_date)::date,'author',c.author,'copy_number',c.version,
        'ready',b.ready,'needs_design',b.detail->'needs_design',
        'copy_approved',b.copy_approved_version=b.version_id,'approved',b.approved_version=b.version_id,
        'change_target',b.change_target,'changes',b.change_reason,'change_assignee',b.change_assignee,
        'designer',dt.assigned_to,'designer_name',f.full_name,
        'design_number',v.version_number,'design_status',v.review_status,
        'matches_copy',v.copy_version=b.version_id,'deliveries',delivery.rows
      ) order by s.kind,s.label,s.id),'[]') into cards
      from private.project_work_sources(r.org,r.project_id,'content'=any(r.lanes),'marketing'=any(r.lanes)) s
      left join private.team_work_plan a on a.project_id=r.project_id and a.source_kind=s.kind and a.source_id=s.id
      left join private.team_copy_owners(r.org,r.project_id) writer on writer.id=a.assignee
      left join private.project_work_briefs b on b.project_id=r.project_id and b.source_kind=s.kind and b.source_id=s.id
      left join private.work_content_versions c on c.id=b.version_id and c.project_id=r.project_id
      left join public.tasks t on s.kind='project_task' and t.id=s.id and t.project_id=r.project_id
      left join public.work_items w on s.kind='engagement_work_item' and w.id=s.id and w.project_id=r.project_id
      left join private.design_assignment_sources d on d.project_id=r.project_id and d.source_kind=s.kind and d.source_id=s.id
      left join public.tasks dt on dt.id=d.task_id and dt.project_id=r.project_id and dt.archived_at is null
      left join public.profiles f on f.id=dt.assigned_to
      left join lateral (
        select dv.version_number,dv.review_status,i.copy_version from private.design_card_versions x
        join public.deliverable_versions dv on dv.id=x.version_id and dv.project_id=r.project_id
        left join private.project_team_design_inputs i on i.design_version=dv.id
        where x.project_id=r.project_id and x.card_kind='project_task' and x.card_id=dt.id
        order by dv.version_number desc limit 1
      ) v on true
      left join lateral (
        select jsonb_agg(jsonb_build_object('destination',m.destination,'due',m.due_at,'state',m.state)
          order by m.due_at,m.destination) as rows from private.marketing_destination_deliveries m
        where 'marketing'=any(r.lanes) and m.organization_id=r.org and m.project_id=r.project_id
          and m.record_kind=s.kind and m.record_id=s.id
      ) delivery on true;
    end if;
    result:=result||jsonb_build_array(jsonb_build_object('project_id',r.project_id,'project_name',r.project_name,
      'lanes',r.lanes,'unread',public.team_work_unread(r.project_id),'cards',cards,'writers',writers,'designs',coalesce(designs->r.project_id::text,'[]')));
  end loop;
  return result;
end;$$;
revoke all on function public.my_team_queue() from public,anon,authenticated;
grant execute on function public.my_team_queue() to anka_design_only;
notify pgrst,'reload schema';
commit;

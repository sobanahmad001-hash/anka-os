-- Only provision dedicated Sphere staff. Keep explicit project overrides, existing
-- task IDs, scope, publication permissions and all milestone checks.
set local lock_timeout='5s';
create function private.sphere_solo_writer(p uuid) returns uuid
language sql stable set search_path='' as $$
 select case when count(*)=1 then (array_agg(w.id))[1] end
 from public.projects j join public.organizations o on o.id=j.organization_id and o.slug='anka-sphere'
 cross join lateral private.delivery_writers(j.organization_id,p) w
 join auth.users u on u.id=w.id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 where j.id=p and j.archived_at is null and not exists(
  select from private.active_team_managers a where a.user_id=w.id)
$$;

create function private.sphere_staff_project(p uuid,only_manager uuid default null)
returns void language plpgsql set search_path='' as $$
declare org uuid; member record;
begin
 select j.organization_id into org from public.projects j join public.organizations o
  on o.id=j.organization_id and o.slug='anka-sphere' and o.status='active'
  where j.id=p and j.archived_at is null and j.status in ('active','planning');
 if not found then return;end if;
 insert into public.project_manager_bindings(organization_id,user_id,project_id,source,source_details)
 select org,g.user_id,p,'explicit',jsonb_build_object('setup','sphere_team','actor_id',auth.uid())
 from private.active_team_managers g where g.organization_id=org
  and (only_manager is null or g.user_id=only_manager)
  and not exists(select from public.project_manager_bindings b where b.project_id=p and b.user_id=g.user_id)
 on conflict do nothing;
 if only_manager is not null then return;end if;
 for member in
  select pool,(array_agg(id))[1] as uid from (
    select u.id,case when m.department_id='design' then 'design' else 'executive' end pool
    from public.organization_memberships m join auth.users u on u.id=m.user_id
    where m.organization_id=org and m.status='active' and m.role='contributor' and m.member_kind='team'
     and u.raw_app_meta_data->>'workspace_scope'='design' and u.deleted_at is null
     and (u.banned_until is null or u.banned_until<=now())
     and (m.department_id='design' or (m.department_id in ('content','marketing')
          and u.raw_app_meta_data @> '{"project_team":true}'))
     and not exists(select from private.active_team_managers g where g.user_id=u.id)
     and not exists(select from public.project_manager_bindings b where b.user_id=u.id and b.status='active')
     and not exists(select from public.organization_memberships x where x.user_id=u.id and x.status='active'
       and (x.organization_id<>org or x.member_kind<>'team' or x.role<>'contributor'))
  ) candidates group by pool having count(*)=1
 loop
  if member.pool='design' then
   insert into private.project_design_queue_members(project_id,user_id) values(p,member.uid) on conflict do nothing;
  else
   insert into private.project_work_roles(project_id,user_id,lane)
     values(p,member.uid,'content'),(p,member.uid,'marketing') on conflict do nothing;
  end if;
 end loop;
end;$$;

-- Activate existing production records without adopting unused inventory or
-- overwriting previously assigned work, drafts under review, or released work.
create function private.sphere_route_open_work(p uuid) returns void
language plpgsql set search_path='' as $$
declare org uuid; writer uuid; tracks jsonb;
begin
 select j.organization_id into org from public.projects j join public.organizations o
 on o.id=j.organization_id and o.slug='anka-sphere' where j.id=p and j.archived_at is null;
 if org is null then return; end if;
 select active->'tracks' into tracks from private.sphere_production_log where project_id=p order by revision desc limit 1;
 if tracks is null then return;end if;
 writer:=private.sphere_solo_writer(p);
 if writer is null then return;end if;
 -- Pick up unstarted shared assignments when an executive joins an active project.
 update private.team_work_plan a set assignee=writer,revision=a.revision+1
 where a.project_id=p and a.assignee is null and exists(
    select from private.sphere_plan_items i where i.project_id=p and i.source_kind=a.source_kind and i.source_id=a.source_id)
 and not exists(select from private.project_work_briefs b where b.project_id=p
    and b.source_kind=a.source_kind and b.source_id=a.source_id)
 and not exists(select from public.tasks t where t.project_id=p and t.id=a.source_id
    and (t.assigned_to is not null or t.archived_at is not null or t.status in ('done','cancelled')));
 insert into private.team_work_plan(project_id,source_kind,source_id,assignee,due,priority)
 select p,s.kind,s.id,writer,null,'normal'
 from private.project_work_sources(org,p,true,true) s
 left join private.project_work_briefs b on b.project_id=p and b.source_kind=s.kind and b.source_id=s.id
 where not coalesce(b.ready,false) and b.approved_version is null
 and ((s.kind='page' and tracks?'website' and b.version_id is not null)
    or (s.kind='guideline_general' and b.version_id is not null)
    or (tracks?'organic' and exists(select from private.marketing_activity_details m
     where m.project_id=p and m.record_kind=s.kind and m.record_id=s.id)
     and not exists(select from public.work_items w where w.project_id=p and w.id=s.id and w.assignee_id is not null)
     and not exists(select from public.tasks t where t.project_id=p and t.id=s.id and t.assigned_to is not null)))
 and not exists(select from private.team_work_plan a where a.project_id=p and a.source_kind=s.kind and a.source_id=s.id)
 on conflict do nothing;
end;$$;
revoke all on function private.sphere_solo_writer(uuid),private.sphere_staff_project(uuid,uuid),
 private.sphere_route_open_work(uuid) from public,anon,authenticated,anka_design_only,service_role;

do $patch$
declare op record; src text;
begin
 for op in select * from (values
 ('public.create_draft_project(uuid,uuid,text,text,text,uuid,uuid,uuid,date,date,text,text)',
  $a$returning id into manager_binding_id;
  end if;$a$,
  $b$returning id into manager_binding_id;
  end if;
  perform private.sphere_staff_project(project_id);$b$),
 ('public.marketing_manager_access(uuid,text,boolean)',
  $a$return coalesce((select jsonb_agg(jsonb_build_object('email',u.email,'id',u.id,'projects',$a$,
  $b$if p_enabled is true then
   perform private.sphere_staff_project(j.id,candidate) from public.projects j where j.organization_id=p_org and j.archived_at is null;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('email',u.email,'id',u.id,'projects',$b$),
 ('public.project_work_members(uuid,text,text[])',
  $a$else delete from private.project_design_queue_members where project_id=p_project and user_id=candidate;end if;$a$,
  $b$else delete from private.project_design_queue_members where project_id=p_project and user_id=candidate;end if;
  if 'content'=any(p_lanes) then perform private.sphere_route_open_work(p_project);end if;$b$),
 ('public.sphere_plan(uuid,text,jsonb,uuid)',
  $a$'intake',private.sphere_intake_stage(p_project),$a$,
  $b$'intake',private.sphere_intake_stage(p_project),'default_writer',private.sphere_solo_writer(p_project),$b$),
 ('public.sphere_plan(uuid,text,jsonb,uuid)',
  $a$owner_id:=nullif(item->>'assignee','')::uuid;$a$,
  $b$owner_id:=coalesce(nullif(item->>'assignee','')::uuid,private.sphere_solo_writer(p_project));$b$),
 ('private.sphere_repeat_generate(private.sphere_repeats)',
  $a$owner_id:=nullif(item->>'assignee','')::uuid;$a$,
  $b$owner_id:=coalesce(nullif(item->>'assignee','')::uuid,private.sphere_solo_writer(s.project_id));$b$),
 ('public.set_team_work_plan(uuid,text,uuid,uuid,date,text,integer)',
  $a$if p_priority is null$a$,
  $b$p_assignee:=coalesce(p_assignee,private.sphere_solo_writer(p_project));
  if p_priority is null$b$),
 ('public.sphere_production(uuid,text,jsonb)',
  $a$who:=(item->>'writer')::uuid;$a$,
  $b$who:=coalesce(nullif(item->>'writer','')::uuid,private.sphere_solo_writer(p_project));$b$),
 ('public.sphere_production(uuid,text,jsonb)',
  $a$or not isfinite(deadline) or who is null
     or not exists(select from private.team_copy_owners(o,p_project) w where w.id=who)$a$,
  $b$or not isfinite(deadline)
     or (who is not null and not exists(select from private.team_copy_owners(o,p_project) w where w.id=who))$b$),
 ('public.sphere_production(uuid,text,jsonb)',
  $a$return jsonb_build_object('revision',n+1);$a$,
  $b$if p_action='activate' then perform private.sphere_route_open_work(p_project);end if;
 return jsonb_build_object('revision',n+1);$b$),
 ('private.sphere_production_queue()',
  $a$'dependency',blocker,'execution_state',stage,'design_task',task,$a$,
  $b$'dependency',blocker,'execution_state',stage,'design_task',task,
       'shared_manager',manager and (card->>'assignee' is null or private.bound_marketing_manager(org,p,(card->>'assignee')::uuid))
         and (card->>'ready' is distinct from 'true' or card->>'change_target'='copy')
         and card->>'approved' is distinct from 'true',$b$),
 ('private.sphere_role_v1(uuid,text,text,uuid,uuid,uuid,jsonb)',
  $a$if not coalesce(brief.ready,false) or brief.version_id is distinct from p_previous$a$,
  $b$if (p_action='approve_copy' and brief.copy_approved_version=p_previous)
     or (p_action='review' and brief.approved_version=p_previous) then
    raise exception 'This version was already approved. Refresh to see the handoff.' using errcode='40001';
  end if;
  if not coalesce(brief.ready,false) or brief.version_id is distinct from p_previous$b$)
 ) x(signature,anchor,replacement)
 loop
  src:=pg_get_functiondef(op.signature::regprocedure);
  if cardinality(string_to_array(src,op.anchor))<>2 then raise exception 'Review % before migrating',op.signature;end if;
  execute replace(src,op.anchor,op.replacement);
 end loop;
end;$patch$;

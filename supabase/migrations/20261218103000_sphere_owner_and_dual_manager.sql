-- Keep the two restricted database roles separate. Switching requires a fresh
-- session and both grants, and never assigns authenticated or an owner role.
set local lock_timeout='5s';

create or replace view private.active_team_managers as
 select g.organization_id,g.user_id from private.marketing_manager_grants g
 join auth.users u on u.id=g.user_id
 join public.organizations o on o.id=g.organization_id and o.status='active'
 join public.organization_memberships m on m.organization_id=g.organization_id and m.user_id=g.user_id
 where g.revoked_at is null and m.member_kind='team' and m.role='contributor' and m.status='active'
 and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 and (u.raw_app_meta_data->>'workspace_scope'='design' or
    (u.raw_app_meta_data @> '{"workspace_scope":"sales","sphere_sales_switch":true}' and
     exists(select from sales_private.invitations i where i.user_id=u.id and i.organization_id=g.organization_id and i.access_level='manager')));

create function public.sphere_manager_workspace(p_workspace text)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); meta jsonb; org uuid;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or
    coalesce(auth.role(),'') not in ('anka_sales_only','anka_design_only') or
    coalesce(p_workspace,'') not in ('sales','design') then raise insufficient_privilege; end if;
 select raw_app_meta_data into meta from auth.users where id=actor and deleted_at is null
   and (banned_until is null or banned_until<=now()) for update;
 if (meta @> '{"sphere_sales_switch":true}') is not true or
   coalesce(meta->>'workspace_scope','') not in ('sales','design') then raise insufficient_privilege; end if;
 select i.organization_id into org from sales_private.invitations i join public.organizations o on o.id=i.organization_id
 where i.user_id=actor and i.access_level='manager' and o.slug='anka-sphere' and o.status='active' for share of i;
 if org is null or (p_workspace='design' and not exists(select from private.active_team_managers m
    where m.user_id=actor and m.organization_id=org)) then raise insufficient_privilege;end if;
 if meta->>'workspace_scope'<>p_workspace then
   update auth.users set raw_app_meta_data=jsonb_set(meta,'{workspace_scope}',to_jsonb(p_workspace)) where id=actor;
 end if;
 return p_workspace;
end;$$;
revoke all on function public.sphere_manager_workspace(text) from public,anon,authenticated,service_role;
grant execute on function public.sphere_manager_workspace(text) to anka_sales_only,anka_design_only;

-- Expired workspace tokens cannot keep using the previous queue. A retry of
-- the switch itself still goes through the complete grant check above.
do $patch$
declare src text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:=$a$if auth.role()='anka_design_only' then$a$;
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected workspace guard';end if;
 execute replace(src,anchor,$b$if auth.role() in ('anka_sales_only','anka_design_only') and auth.jwt()->>'client_id' is null
       and current_setting('request.path',true)='/rpc/sphere_manager_workspace' then return; end if;
  if auth.role()='anka_design_only' and exists(select from auth.users u where u.id=auth.uid()
     and u.raw_app_meta_data->>'workspace_scope'='sales') then raise insufficient_privilege; end if;
  $b$||anchor);
end;$patch$;

-- Owner grants and revocations must not strand a Sales manager on the other side.
do $patch$
declare src text:=pg_get_functiondef('public.marketing_manager_access(uuid,text,boolean)'::regprocedure);
 anchor text:=$a$if p_enabled then$a$;
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected manager grant routine';end if;
 execute replace(src,anchor,$b$if exists(select from auth.users u join sales_private.invitations i on i.user_id=u.id
      where u.id=candidate and i.organization_id=p_org and i.access_level='manager'
      and u.raw_app_meta_data @> '{"sphere_sales_switch":true}' and scope in ('sales','design')) then
    if p_enabled then
      if not exists(select from public.organization_memberships where user_id=candidate and organization_id=p_org
        and member_kind='team' and status='active' and role='contributor') or
        exists(select from public.organization_memberships where user_id=candidate and organization_id<>p_org and status='active')
        then raise insufficient_privilege;end if;
      insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
      values(p_org,candidate,actor) on conflict (user_id) where revoked_at is null do nothing;
      if not exists(select from private.marketing_manager_grants where organization_id=p_org and user_id=candidate and revoked_at is null)
        then raise insufficient_privilege;end if;
      update auth.users set raw_app_meta_data=raw_app_meta_data||'{"marketing_manager":true,"project_team":true}'::jsonb where id=candidate;
    else
      update private.marketing_manager_grants set revoked_at=clock_timestamp(),revoked_by=actor
       where organization_id=p_org and user_id=candidate and revoked_at is null;
      update auth.users set raw_app_meta_data=(raw_app_meta_data-'marketing_manager')||'{"workspace_scope":"sales"}'::jsonb where id=candidate;
    end if;
   els$b$||anchor);
end;$patch$;

-- Restore the canonical draft and activation commands for current owners.
-- The ordinary project guard still validates project identity and client links.
do $patch$
declare src text:=pg_get_functiondef('private.sphere_guard_project_setup()'::regprocedure);
 anchor text:=$a$if actor is null or auth.role() is distinct from 'anka_design_only'$a$;
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected project guard';end if;
 execute replace(src,anchor,$b$if auth.role()='authenticated' and auth.jwt()->>'client_id' is null and actor is not null
     and exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
       where m.organization_id=new.organization_id and m.user_id=actor and m.role='system_owner'
        and m.status='active' and o.status='active' and m.member_kind='team') then
    if (tg_op='INSERT' and new.status='planning' and new.owner_id is not null)
       or (tg_op='UPDATE' and old.status='planning' and old.archived_at is null and new.archived_at is null and exists(
         select from private.n2_project_commands c where c.organization_id=new.organization_id and c.project_id=new.id
          and c.actor_id=actor and c.command='activate' and c.transaction_id=txid_current()))
      then return new; end if;
    raise insufficient_privilege;
  end if;
  $b$||anchor);
end;$patch$;

-- An explicit calendar handoff takes priority among eligible project managers.
-- Keep all reviewer exclusions and release permissions intact.
do $patch$
declare src text:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor text:='order by (i.review_owner=g.user_id) desc nulls last,g.user_id limit 1;';
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected manager routing';end if;
 execute replace(src,anchor,$b$order by (
   not coalesce(b.ready,false) and exists (
     select from private.marketing_activity_details a where a.project_id=p_project
      and a.record_kind=p_kind and a.record_id=p_source
      and ((p_kind='engagement_work_item' and exists(select from public.work_items w where w.id=p_source
          and w.project_id=p_project and w.deleted_at is null and w.assignee_id=g.user_id))
        or (p_kind='project_task' and exists(select from public.tasks t where t.id=p_source
          and t.project_id=p_project and t.archived_at is null and t.assigned_to=g.user_id)))
   )) desc, (i.review_owner=g.user_id) desc nulls last,g.user_id limit 1;$b$);
end;$patch$;

-- Classify destinations from live project grants, never from the editor.
create function private.sphere_assignment_routes(o uuid,p uuid,person uuid) returns text[]
language sql stable set search_path='' as $$
 select case
  when u.raw_app_meta_data->>'workspace_scope' is null then array['standard']
  when private.bound_marketing_manager(o,p,person) then array['manager']
  when m.role='contributor' and u.raw_app_meta_data->>'workspace_scope'='design' then
   array(select r.lane from private.project_work_roles r where r.project_id=p and r.user_id=person and r.lane in ('content','marketing')
    union select 'design' where m.department_id='design' and (exists(select from private.project_design_queue_members g
      where g.project_id=p and g.user_id=person) or exists(select from private.project_work_roles r where r.project_id=p and r.user_id=person and r.lane='design')))
  else array[]::text[] end
 from public.organization_memberships m join auth.users u on u.id=m.user_id
 where m.user_id=person and m.organization_id=o and m.member_kind='team' and m.status='active'
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
$$;
revoke all on function private.sphere_assignment_routes(uuid,uuid,uuid) from public,anon,authenticated,service_role,anka_design_only,anka_sales_only;

-- An owner assignment to an existing calendar activity must also set the
-- editorial owner. Never copy publication dates into editorial deadlines.
create function private.sphere_route_assignment() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 k text; person uuid; previous uuid; routes text[]; editorial boolean;
 plan private.team_work_plan; writer uuid;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or
    not exists(select from public.organizations o where o.id=new.organization_id and o.slug='anka-sphere') then return new;end if;
 if tg_table_name='tasks' then
   k:='project_task'; person:=new.assigned_to; previous:=old.assigned_to;
 else
   k:='engagement_work_item'; person:=new.assignee_id; previous:=old.assignee_id;
 end if;
 if person is not distinct from previous and new.department_id is not distinct from old.department_id then return new;end if;
 if person is null and previous is null then return new;end if;
 editorial:=new.department_id='marketing' and exists(select from private.marketing_activity_details a
   where a.organization_id=new.organization_id and a.project_id=new.project_id and a.record_kind=k and a.record_id=new.id);
 if person is not null then
   routes:=coalesce(private.sphere_assignment_routes(new.organization_id,new.project_id,person),'{}');
   if 'manager'=any(routes) and not editorial then
      raise exception 'Assign a contributor for this work. Managers coordinate it in the team workspace.' using errcode='22023';
   elsif not (routes && array['standard','manager']) then
     if editorial then
       if not ('content'=any(routes)) then raise exception 'Assign a project writer or manager. Assign the designer from the approved brief.' using errcode='22023';end if;
       writer:=person;
     elsif coalesce(new.department_id=any(routes),false) is false then
       raise exception 'This person cannot see work in that project department. Check project roles.' using errcode='22023';
     end if;
   end if;
 end if;
 select * into plan from private.team_work_plan a where a.project_id=new.project_id and a.source_kind=k and a.source_id=new.id for update;
 if found and plan.assignee is distinct from previous and plan.assignee is not null and plan.assignee is distinct from person then
   raise exception 'This record has a different team writer. Review that assignment first.' using errcode='40001';
 end if;
 if not editorial then
   if plan.assignee is not null and plan.assignee is distinct from person then
     raise exception 'Reassign this planned item from its team brief.' using errcode='22023';end if;
   return new;
 end if;
 if plan.assignee is not distinct from writer then return new;end if;
 if private.team_manager_allowed(new.organization_id,new.project_id,auth.uid()) is not true then raise insufficient_privilege;end if;
 if plan.project_id is null then
  insert into private.team_work_plan(project_id,source_kind,source_id,assignee,due,priority)
  values(new.project_id,k,new.id,writer,null,'normal');
 else
  update private.team_work_plan set assignee=writer,revision=revision+1
  where project_id=new.project_id and source_kind=k and source_id=new.id;
 end if;
 update private.project_work_briefs b set change_assignee=coalesce(writer,v.author)
   from private.work_content_versions v where b.version_id=v.id and b.project_id=new.project_id
   and b.source_kind=k and b.source_id=new.id and b.change_target='copy';
 return new;
end;$$;
revoke all on function private.sphere_route_assignment() from public,anon,authenticated,service_role,anka_design_only,anka_sales_only;
create trigger sphere_route_work after update of assignee_id,department_id on public.work_items
 for each row execute function private.sphere_route_assignment();
create trigger sphere_route_task after update of assigned_to,department_id on public.tasks
 for each row execute function private.sphere_route_assignment();

-- Mirror a manager's writer change on the existing calendar card.
create function private.sphere_calendar_owner() returns trigger
language plpgsql security definer set search_path='' as $$
declare prior uuid;
begin
 if auth.role() is distinct from 'anka_design_only' or (tg_op='UPDATE' and new.assignee is not distinct from old.assignee)
   or not exists(select from private.marketing_activity_details a where a.project_id=new.project_id
     and a.record_kind=new.source_kind and a.record_id=new.source_id)
   or exists(select from private.sphere_plan_items i where i.project_id=new.project_id
     and i.source_kind=new.source_kind and i.source_id=new.source_id) then return new;end if;
 if tg_op='UPDATE' then prior:=old.assignee;end if;
 if new.assignee is null and prior is null then return new;end if;
 if new.source_kind='engagement_work_item' then
   update public.work_items set assignee_id=new.assignee where project_id=new.project_id and id=new.source_id
    and deleted_at is null and department_id='marketing' and (assignee_id is null or assignee_id in (prior,new.assignee,auth.uid()));
 elsif new.source_kind='project_task' then
   update public.tasks set assigned_to=new.assignee where project_id=new.project_id and id=new.source_id
    and archived_at is null and department_id='marketing' and (assigned_to is null or assigned_to in (prior,new.assignee,auth.uid()));
 else return new;end if;
 if not found then raise exception 'Check the current Project Work owner before reassigning.' using errcode='40001';end if;
 return new;
end;$$;
revoke all on function private.sphere_calendar_owner() from public,anon,authenticated,service_role,anka_design_only,anka_sales_only;
create trigger sphere_calendar_owner after insert or update of assignee on private.team_work_plan for each row execute function private.sphere_calendar_owner();

create function public.sphere_project_journey(p_org uuid,p_project uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare pages jsonb; social jsonb; routes jsonb;
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or auth.uid() is null
    or not exists(select from public.projects p join public.organizations o on o.id=p.organization_id
      join public.organization_memberships m on m.organization_id=p.organization_id
      where p.id=p_project and p.organization_id=p_org and p.archived_at is null and o.slug='anka-sphere'
       and o.status='active' and m.user_id=auth.uid() and m.status='active' and m.member_kind='team' and m.role='system_owner')
 then raise insufficient_privilege;end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','title',coalesce(r->>'title',r->>'path'),
   'state',private.sphere_execution_state(p_project,'page',(r->>'id')::uuid),
   'copy',b.copy_approved_version is not null and b.copy_approved_version=b.version_id,
   'design',b.approved_design_version is not null) order by r->>'path'),'[]')
 into pages from private.website_inventory_rows(p_org,p_project) r left join private.project_work_briefs b
 on b.project_id=p_project and b.source_kind='page' and b.source_id=(r->>'id')::uuid;
 select coalesce(jsonb_agg(jsonb_build_object('key',a.record_kind||':'||a.record_id::text,
   'state',private.sphere_execution_state(p_project,a.record_kind,a.record_id),
   'approved',b.approved_version is not null and b.approved_version=b.version_id,
   'assigned',coalesce(w.assignee_id,t.assigned_to) is not null or plan.assignee is not null)),'[]') into social
 from private.marketing_activity_details a
 left join public.tasks t on a.record_kind='project_task' and t.project_id=p_project and t.id=a.record_id and t.archived_at is null
 left join public.work_items w on a.record_kind='engagement_work_item' and w.project_id=p_project and w.id=a.record_id and w.deleted_at is null
 left join private.project_work_briefs b on b.project_id=p_project and b.source_kind=a.record_kind and b.source_id=a.record_id
 left join private.team_work_plan plan on plan.project_id=p_project and plan.source_kind=a.record_kind and plan.source_id=a.record_id
 where a.organization_id=p_org and a.project_id=p_project and coalesce(w.id,t.id) is not null;
 select coalesce(jsonb_object_agg(m.user_id,private.sphere_assignment_routes(p_org,p_project,m.user_id)),'{}') into routes
 from public.organization_memberships m where m.organization_id=p_org and m.status='active' and m.member_kind='team';
 return jsonb_build_object('project',p_project,'organization',p_org,'pages',pages,'calendar',social,'routes',routes);
end;$$;
revoke all on function public.sphere_project_journey(uuid,uuid) from public,anon,service_role,anka_sales_only,anka_design_only;
grant execute on function public.sphere_project_journey(uuid,uuid) to authenticated;
notify pgrst,'reload schema';

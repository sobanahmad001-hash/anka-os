-- Preserve the current grant, inventory, design and editorial checks. A direct
-- assignment is a reference to its original record, never another production plan.
alter function public.my_team_queue() set schema private;
alter function private.my_team_queue() rename to sphere_production_queue;
revoke all on function private.sphere_production_queue() from public, anon, authenticated, anka_design_only, service_role;

create function public.my_team_queue() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); project jsonb; p uuid; org uuid; direct jsonb; result jsonb:='[]';
begin
 if auth.role() is distinct from 'anka_design_only' or actor is null or auth.jwt()->>'client_id' is not null then
   raise insufficient_privilege;
 end if;
 for project in select * from jsonb_array_elements(private.sphere_production_queue()) loop
   p:=(project->>'project_id')::uuid;
   select organization_id into strict org from public.projects where id=p and archived_at is null;
   if project->'lanes' ?| array['content','marketing'] and not (project->'lanes' ? 'manager') then
     select coalesce(jsonb_agg(to_jsonb(a) order by a.due,a.kind,a.id),'[]') into direct
     from (
       select 'project_task'::text kind,id,title,status::text,due_date::date due,department_id as lane,assigned_to assignee
        from public.tasks where organization_id=org and project_id=p and assigned_to=actor and archived_at is null
       union all
       select 'engagement_work_item',id,title,status::text,due_date::date,department_id,assignee_id
        from public.work_items where organization_id=org and project_id=p and assignee_id=actor and deleted_at is null
     ) a
     where a.lane in ('content','marketing') and project->'lanes' ? a.lane
     and not exists (select from private.team_work_plan t where t.project_id=p and t.source_kind=a.kind and t.source_id=a.id)
     and not exists (select from jsonb_array_elements(project->'cards') c where c->>'kind'=a.kind and c->>'id'=a.id::text)
     and not exists (select from private.design_assignment_sources d where d.project_id=p and d.task_id=a.id and a.kind='project_task');
     project:=project||jsonb_build_object('direct',direct);
   end if;
   result:=result||jsonb_build_array(project);
 end loop;
 return result;
end;$$;
revoke all on function public.my_team_queue() from public, anon, authenticated, service_role;
grant execute on function public.my_team_queue() to anka_design_only;

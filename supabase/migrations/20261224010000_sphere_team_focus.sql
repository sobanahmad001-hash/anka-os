-- Enrich only the already scoped cards. Keep campaign addresses and bodies private.
CREATE OR REPLACE FUNCTION public.my_team_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

   if project->'lanes' ? 'manager' and private.bound_marketing_manager(org,p,actor) then
     project:=project||jsonb_build_object('pipeline',private.sphere_manager_context(p)-'saved_draft',
      'design_queue',coalesce((select jsonb_agg(jsonb_build_object(
       'id',a.id,'title',a.title,'state',a.state,'due',a.due,'assignee',f.full_name,
       'kind',a.kind,'source_id',a.source_id,'source_kind',a.source_kind) order by a.due,a.title,a.id)
       from (
        select t.id,t.title,t.status::text state,t.due_date::date due,t.assigned_to uid,'project_task' kind,d.source_id,d.source_kind
        from public.tasks t left join private.design_assignment_sources d on d.project_id=t.project_id and d.task_id=t.id
        where t.organization_id=org and t.project_id=p and t.department_id='design' and t.archived_at is null
        union all
        select w.id,w.title,w.status::text,w.due_date::date,w.assignee_id,'work_item',null::uuid,null::text
        from public.work_items w where w.organization_id=org and w.project_id=p and w.department_id='design' and w.deleted_at is null
       ) a left join public.profiles f on f.id=a.uid
      ),'[]'::jsonb));
   end if;
   if project->'lanes' ?| array['content','marketing','manager'] then
     project:=project||jsonb_build_object('content_view',exists(
       select from public.organization_memberships m where m.organization_id=org and m.user_id=actor
         and m.status='active' and m.department_id='content'),
       'cards',coalesce((select jsonb_agg(item||jsonb_strip_nulls(jsonb_build_object(
         'channel',d.channel,'email_release',case when c.id is not null then
           jsonb_build_object('state',c.state,'due',c.due_at) end)) order by ord)
         from jsonb_array_elements(project->'cards') with ordinality a(item,ord)
         left join private.marketing_activity_details d on d.project_id=p and d.organization_id=org
           and d.record_kind=item->>'kind' and d.record_id::text=item->>'id'
         left join private.sphere_email_links l on d.channel='email' and l.project_id=p and l.kind=d.record_kind
           and l.source=d.record_id and project?'pipeline'
         left join sales_private.reach_campaigns c on c.id=l.campaign and c.org_id=org and c.project_id=p),'[]'::jsonb));
   end if;
   result:=result||jsonb_build_array(project);
 end loop;
 return result;
end;$function$
;

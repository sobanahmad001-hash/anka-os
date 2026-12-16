-- The manager's portfolio is for visibility only. Keep projects, setup drafts,
-- contributor queues and every write on their existing assigned-project paths.
-- Extend the list response in place so other actions and grants remain intact.
set local lock_timeout = '4s';
do $migration$
declare
  original text := pg_get_functiondef('public.marketing_manager_projects(text,uuid,uuid,jsonb)'::regprocedure);
  anchor constant text := $old$'projects',projects,'clients',private.sphere_client_directory(org),$old$;
  insertion constant text := $new$
      'project_directory',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'id',p.id,'name',p.name,'type',p.engagement_type,'status',p.status,
          'archived',p.archived_at is not null,'start_date',p.start_date,
          'due_date',p.due_date,'client_name',c.name,'priority',p.priority,
          'health',p.health
        ) order by (p.archived_at is not null),lower(p.name),p.id),'[]'::jsonb)
        from public.projects p
        left join public.clients c on c.organization_id=p.organization_id and c.id=p.client_id
        where p.organization_id=org
      ),$new$;
begin
  if strpos(original,'''project_directory''')>0 then return; end if;
  if array_length(string_to_array(original,anchor),1) is distinct from 2
     or strpos(original,'private.active_team_managers')=0
     or strpos(original,'private.bound_marketing_manager')=0 then
    raise exception 'Manager project controls changed. Review the directory migration.';
  end if;
  execute replace(original,anchor,anchor||insertion);
end;
$migration$;

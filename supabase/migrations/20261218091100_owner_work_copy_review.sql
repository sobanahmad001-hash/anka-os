begin;
set local lock_timeout='5s';

-- The role check is organization-specific for every kind of Work brief.
-- Keep the exception limited to the source kinds supported by project_role_work.
do $migration$
declare
 fn text; anchor text; previous_constraint name;
 copy_kinds constant text := $kinds$p_kind in ('page','guideline_general','project_task','engagement_work_item')$kinds$;
begin
 select conname into strict previous_constraint from pg_constraint
 where conrelid='private.team_review_events'::regclass and contype='c'
   and pg_get_constraintdef(oid) like '%owner_self_review%'
   and pg_get_constraintdef(oid) like '%source_kind%' and pg_get_constraintdef(oid) like '%approve_copy%';
 execute format('alter table private.team_review_events drop constraint %I',previous_constraint);
 alter table private.team_review_events add constraint team_review_owner_copy_kind
   check (not owner_self_review or (source_kind in ('page','guideline_general','project_task','engagement_work_item')
      and action in ('approve_copy','review')));

 fn:=pg_get_functiondef('public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:=$old$p_kind='page' and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,auth.uid())$old$;
 if strpos(fn,anchor)=0 then raise exception 'Missing owner copy review boundary';end if;
 execute replace(fn,anchor,replace(anchor,'p_kind=''page''',copy_kinds));

 fn:=pg_get_functiondef('private.sphere_role_v1(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:=$old$p_kind='page' and p_action in ('approve_copy','review') and prior.id=p_previous and prior.author=actor$old$;
 if strpos(fn,anchor)=0 then raise exception 'Missing exact owner review receipt';end if;
 execute replace(fn,anchor,replace(anchor,'p_kind=''page''',copy_kinds));

 fn:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor:='if reviewer is null and p_kind=''page'' and b.ready';
 if strpos(fn,anchor)=0 then raise exception 'Missing owner reviewer fallback';end if;
 execute replace(fn,anchor,replace(anchor,'p_kind=''page''',copy_kinds));
end;$migration$;
commit;

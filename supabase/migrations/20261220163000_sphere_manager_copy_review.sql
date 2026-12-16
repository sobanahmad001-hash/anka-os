begin;
set local lock_timeout='5s';

-- Only an active Marketing Manager on this exact project can use the
-- exception. The reader of the receipt may be a different user.
create function private.sphere_copy_manager(p_project uuid,p_actor uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(
   select from public.projects p join auth.users u on u.id=p_actor
   where p.id=p_project and p.archived_at is null
     and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
     and private.bound_marketing_manager(p.organization_id,p.id,u.id)
 )
$$;
revoke all on function private.sphere_copy_manager(uuid,uuid)
 from public,anon,authenticated,anka_design_only,service_role;

alter table private.team_review_events
 add column manager_self_review boolean not null default false,
 add constraint team_review_manager_copy_kind check (
   not manager_self_review or (not owner_self_review and copy_version is not null
   and source_kind in ('page','guideline_general','project_task','engagement_work_item')
   and action in ('approve_copy','review'))
 );

-- Keep later deployment-specific project checks, designer routing, locks,
-- version comparisons and existing privileges. Fail closed on schema drift.
do $migration$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:=$a$and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,auth.uid()))$a$;
 if strpos(fn,anchor)=0 then raise exception 'Unknown Work review guard';end if;
 execute replace(fn,anchor,$b$and (
          (auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,auth.uid()))
          or (auth.role()='anka_design_only' and auth.jwt()->>'client_id' is null
              and private.sphere_copy_manager(p_project,auth.uid()))))$b$);

 -- The page path also records its own version and checksum. Keep the direct
 -- API grants as-is. The team calls this from project_role_work.
 fn:=pg_get_functiondef('public.approve_website_page_content(uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor:=$a$and (auth.role() is distinct from 'authenticated' or not private.sphere_page_copy_owner(p_project,auth.uid())) then$a$;
 if strpos(fn,anchor)=0 then raise exception 'Unknown page copy guard';end if;
 execute replace(fn,anchor,$b$and (auth.role() is distinct from 'authenticated' or not private.sphere_page_copy_owner(p_project,auth.uid()))
   and (auth.role() is distinct from 'anka_design_only' or not private.sphere_copy_manager(p_project,auth.uid())) then$b$);

 fn:=pg_get_functiondef('private.sphere_role_v1(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:='design_version,reason,owner_self_review)';
 if strpos(fn,anchor)=0 then raise exception 'Unknown review columns';end if;
 fn:=replace(fn,anchor,'design_version,reason,owner_self_review,manager_self_review)');
 anchor:=$a$and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,actor),false));$a$;
 if strpos(fn,anchor)=0 then raise exception 'Unknown review receipt';end if;
 execute replace(fn,anchor,$b$and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,actor),false),
       coalesce(p_action in ('approve_copy','review') and prior.id=p_previous and prior.author=actor
         and auth.role()='anka_design_only' and auth.jwt()->>'client_id' is null
         and private.sphere_copy_manager(p_project,actor),false));$b$);

 -- Keep another assigned reviewer's queue intact. A sole manager gets
 -- their own submitted draft in Review instead of waiting for the owner.
 fn:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor:='and v.project_id=p_project and private.sphere_page_copy_owner(p_project,v.author);';
 if strpos(fn,anchor)=0 then raise exception 'Unknown review routing';end if;
 execute replace(fn,anchor,$b$and v.project_id=p_project and (private.sphere_page_copy_owner(p_project,v.author)
       or private.sphere_copy_manager(p_project,v.author));$b$);

 -- Do not grandfather any old unmarked decisions or bypass design, QA,
 -- destination or publishing checks.
 fn:=pg_get_functiondef('public.sphere_reviewed_draft(uuid,uuid)'::regprocedure);
 anchor:='(r.owner_self_review and r.actor=v.author and private.sphere_page_copy_owner(p_project,r.actor))';
 if strpos(fn,anchor)=0 then raise exception 'Unknown draft receipt guard';end if;
 execute replace(fn,anchor,anchor||$b$ or
   (r.manager_self_review and r.actor=v.author and private.sphere_copy_manager(p_project,r.actor))$b$);
end;$migration$;
notify pgrst,'reload schema';
commit;

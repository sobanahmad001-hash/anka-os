begin;
set local lock_timeout='5s';

-- A project owner, contributor or departmental manager is not necessarily an
-- organization owner. Resolve the actual organization from the project.
create function private.sphere_page_copy_owner(p_project uuid,p_actor uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select from public.projects p join public.organizations o on o.id=p.organization_id
   join public.organization_memberships m on m.organization_id=p.organization_id and m.user_id=p_actor
   join auth.users u on u.id=m.user_id
   where p.id=p_project and p.archived_at is null and o.status='active'
     and m.role='system_owner' and m.member_kind='team' and m.status='active'
     and nullif(u.raw_app_meta_data->>'workspace_scope','') is null
     and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
$$;
revoke all on function private.sphere_page_copy_owner(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Existing records retain their actual review provenance. Only a new, explicit
-- decision on an exact submitted version may record the owner exception.
alter table private.team_review_events add column owner_self_review boolean not null default false
 check (not owner_self_review or (source_kind='page' and action in ('approve_copy','review')));

do $migration$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:='and b.version_id=p_previous and b.copy_approved_version is distinct from b.version_id';
 if strpos(fn,anchor)=0 then raise exception 'Missing Work copy reviewer check';end if;
 execute replace(fn,anchor,anchor||$owner$
        and not (p_kind='page' and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,auth.uid()))$owner$);

 fn:=pg_get_functiondef('private.sphere_role_v1(uuid,text,text,uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:=$old$copy_version,design_version,reason)
     values(p_request,p_project,p_kind,p_source,actor,p_action,p_previous,seen,reason);$old$;
 if strpos(fn,anchor)=0 then raise exception 'Missing Work decision receipt';end if;
 execute replace(fn,anchor,$new$copy_version,design_version,reason,owner_self_review)
     values(p_request,p_project,p_kind,p_source,actor,p_action,p_previous,seen,reason,coalesce(
       p_kind='page' and p_action in ('approve_copy','review') and prior.id=p_previous and prior.author=actor
       and auth.role()='authenticated' and private.sphere_page_copy_owner(p_project,actor),false));$new$);

 -- Preserve the same reviewer boundary on the direct page-copy API. Only
 -- the Work review action above can issue the receipt consumed by draft QA.
 fn:=pg_get_functiondef('public.approve_website_page_content(uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor:='if not exists(select from private.work_asset_pins';
 if strpos(fn,anchor)=0 then raise exception 'Missing attached page copy check';end if;
 execute replace(fn,anchor,$new$if team.version_id=p_version and v.author=auth.uid()
   and (auth.role() is distinct from 'authenticated' or not private.sphere_page_copy_owner(p_project,auth.uid())) then
     raise exception 'A different eligible manager must approve your copy.' using errcode='42501';
 end if;
 $new$||anchor);

 fn:=pg_get_functiondef('public.sphere_reviewed_draft(uuid,uuid)'::regprocedure);
 anchor:='and r.actor<>v.author';
 if strpos(fn,anchor)=0 then raise exception 'Missing signed draft reviewer check';end if;
 execute replace(fn,anchor,$new$and (r.actor<>v.author or
   (r.owner_self_review and r.actor=v.author and private.sphere_page_copy_owner(p_project,r.actor)))$new$);

 -- Prefer the normal independent reviewer. When that queue is empty an
 -- eligible organization owner can pick up their submitted page copy.
 fn:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor:='if not coalesce(b.ready,false) or b.change_target=''copy'' then';
 if strpos(fn,anchor)=0 then raise exception 'Missing Work reviewer routing';end if;
 execute replace(fn,anchor,$new$if reviewer is null and p_kind='page' and b.ready
      and b.copy_approved_version is distinct from b.version_id and b.change_target is null then
   select v.author into reviewer from private.work_content_versions v where v.id=b.version_id
     and v.project_id=p_project and private.sphere_page_copy_owner(p_project,v.author);
 end if;
 $new$||anchor);
end;$migration$;
notify pgrst,'reload schema';
commit;

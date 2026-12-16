begin;
set local lock_timeout='5s';
-- If the sole manager wrote the page, route the exact submitted wording to
-- the organization owner. No review or publishing permission is granted here.
do $patch$
declare fn text:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor text:=$a$if not coalesce(b.ready,false) or b.change_target='copy' then$a$;
begin
 if strpos(fn,anchor)=0 then raise exception 'Unknown page review routing';end if;
 execute replace(fn,anchor,$new$
 if reviewer is null and p_kind='page' and b.ready and b.change_target is null
  and b.copy_approved_version is distinct from b.version_id and exists(
   select from private.work_content_versions v where v.project_id=p_project and v.id=b.version_id
     and private.bound_marketing_manager(org,p_project,v.author)) then
    select m.user_id into reviewer from public.organization_memberships m
     join public.projects j on j.id=p_project and j.organization_id=m.organization_id
     where m.organization_id=org and m.role='system_owner' and m.status='active'
       and private.sphere_page_copy_owner(p_project,m.user_id)
     order by (m.user_id=j.owner_id) desc nulls last,m.user_id limit 1;
 end if;
 $new$||anchor);
end;$patch$;
commit;

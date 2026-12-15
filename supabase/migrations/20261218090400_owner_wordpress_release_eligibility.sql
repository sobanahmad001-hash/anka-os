begin;
set local lock_timeout='5s';

-- A newly restored owner must review again before using an earlier authorization.
create function private.sphere_stamp_owner_transition() returns trigger
language plpgsql set search_path='' as $$
begin
 new.updated_at:=clock_timestamp();
 return new;
end;$$;
revoke all on function private.sphere_stamp_owner_transition() from public;
create trigger sphere_owner_requalified before update of organization_id,user_id,role,status,member_kind
on public.organization_memberships for each row
when (new.role='system_owner' and new.member_kind='team' and new.status='active'
 and (old.organization_id,old.user_id,old.role,old.status,old.member_kind) is distinct from
     (new.organization_id,new.user_id,new.role,new.status,new.member_kind))
execute function private.sphere_stamp_owner_transition();

-- Preserve destination-specific delegated grants for every provider.
create or replace function private.sphere_permitted(p_project uuid,p_provider text,p_target uuid,p_actor uuid,p_since timestamptz default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.sphere_publishers g
 join private.sphere_destinations d using(project_id,provider,target_id)
 join private.sphere_eligible_managers m on m.binding_id=g.binding_id and m.user_id=g.manager_id and m.project_id=g.project_id
 where g.project_id=p_project and g.provider=p_provider and g.target_id=p_target and g.manager_id=p_actor
 and g.revoked_at is null and (p_since is null or g.granted_at<=p_since))
 or (p_provider is not distinct from 'wordpress' and exists(
   select from private.sphere_destinations d
   join private.website_publication_targets t on t.id=d.target_id and t.project_id=d.project_id
   join public.projects p on p.id=t.project_id and p.organization_id=t.organization_id and p.archived_at is null
   join public.organizations o on o.id=p.organization_id and o.status='active'
   join public.engagements e on e.id=t.engagement_id and e.organization_id=o.id and e.project_id=p.id and e.status='active'
   join public.organization_memberships m on m.organization_id=o.id and m.user_id=p_actor
   join auth.users u on u.id=m.user_id
   where d.provider='wordpress' and d.target_id=p_target and d.project_id=p_project
   and m.role='system_owner' and m.member_kind='team' and m.status='active'
   and (auth.uid() is distinct from p_actor or auth.role() in ('authenticated','service_role'))
   and nullif(u.raw_app_meta_data->>'workspace_scope','') is null
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
   and (p_since is null or m.updated_at<=p_since)))
$$;

-- Keep a delegated publisher first in the Work queue. When nobody is delegated,
-- the owner eligible for this exact site can take the page release.
do $patch$
declare fn text:=pg_get_functiondef('private.sphere_next_owner(uuid,text,uuid)'::regprocedure);
 anchor text:='if publisher is not null then return publisher; end if;';
begin
 if strpos(fn,anchor)=0 then raise exception 'Work publisher routing changed';end if;
 execute replace(fn,anchor,anchor||$owner$
     if p_kind='page' and destination->>'provider'='wordpress' then
       select m.user_id into publisher from public.organization_memberships m
       where m.organization_id=org and m.role='system_owner' and m.member_kind='team' and m.status='active'
        and private.sphere_permitted(p_project,'wordpress',(destination->>'target')::uuid,m.user_id)
       order by m.user_id limit 1;
       if publisher is not null then return publisher;end if;
     end if;
 $owner$);
end;$patch$;

-- Status for the ordinary page editor. Its answer never supplies an execution receipt.
create function public.sphere_wordpress_readiness(p_project uuid,p_page uuid,p_target uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare s jsonb;
begin
 if auth.role() is distinct from 'authenticated' or auth.uid() is null or auth.jwt()->>'client_id' is not null
   or public.sphere_can_publish(p_project,'wordpress',p_target) is not true then return 'access_required';end if;
 s:=private.sphere_page_context(p_project,p_page);
 if s is null or s->>'target' is distinct from p_target::text then return 'check_destination';end if;
 if s->>'hold'='true' then return 'hold';end if;
 if s->>'client'='true' then return 'client';end if;
 if s->>'approved' is distinct from 'true' then return 'business_approval';end if;
 if s#>>'{paired,post}' is null then return 'private_draft';end if;
 if s->>'seo_matches' is distinct from 'true' then return 'seo';end if;
 if s#>>'{source,qa}' is null or s#>>'{source,approval}' is null or s#>>'{evidence,qa,preview,digest}' is null then return 'qa';end if;
 if s#>>'{evidence,authorize,id}' is null then return 'authorization';end if;
 return coalesce(s->>'state','check_destination');
end;$$;
revoke all on function public.sphere_wordpress_readiness(uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_wordpress_readiness(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

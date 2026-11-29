begin;
-- Metadata only, for the signed-in person's previously authorized clients.
-- Listing does not restore access and does not expose provider credentials.
create function public.list_hybrid_oauth_connections() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.role()<>'authenticated' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(jsonb_build_object(
  'client_id',g.client_id,'client_name',c.client_name,'organization_id',g.organization_id,
  'project_id',g.project_id,'project_name',p.name,'can_save',g.can_save,'revoked_at',g.revoked_at)),'[]')
 from private.hybrid_oauth_grants g join auth.oauth_clients c on c.id=g.client_id and c.deleted_at is null
 join public.projects p on p.id=g.project_id and p.organization_id=g.organization_id
 where g.user_id=auth.uid());
end;$$;
create function public.reauthorize_hybrid_oauth_grant(p_client uuid,p_org uuid,p_project uuid,p_save boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.role()<>'authenticated' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 -- Lock the caller's own prior grant. An arbitrary or deleted client cannot be
 -- introduced through this recovery surface. Keep normal project/access checks.
 perform 1 from private.hybrid_oauth_grants g join auth.oauth_clients c on c.id=g.client_id
 where g.user_id=auth.uid() and g.client_id=p_client and c.deleted_at is null for update of g;
 if not found then raise insufficient_privilege;end if;
 perform public.set_hybrid_oauth_grant(p_client,p_org,p_project,p_save,false);
end;$$;
revoke all on function public.list_hybrid_oauth_connections(),public.reauthorize_hybrid_oauth_grant(uuid,uuid,uuid,boolean) from public,anon,service_role,hybrid_mcp;
grant execute on function public.list_hybrid_oauth_connections(),public.reauthorize_hybrid_oauth_grant(uuid,uuid,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;

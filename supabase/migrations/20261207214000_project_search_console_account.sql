begin;
create or replace function public.gsc_settings(p_org uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare scope jsonb; binding private.gsc_property_bindings; choices jsonb; account jsonb;
begin
 scope:=public.work_drive_settings(p_org,p_project);
 select * into binding from private.gsc_property_bindings where project_id=p_project and organization_id=p_org;
 if (scope->>'manage')::boolean and exists(select from public.organization_memberships where organization_id=p_org and user_id=auth.uid() and status='active' and role in ('system_owner','operations_admin','executive')) then
   select jsonb_agg(to_jsonb(c)||jsonb_build_object('email',i.public_config->>'authorized_email') order by c.label,c.connection)
     into choices from private.gsc_choices(p_org,p_project)c
     join public.integration_connections i on i.id=c.connection and i.organization_id=p_org;
   select jsonb_build_object('connection',i.id,'email',i.public_config->>'authorized_email','status',i.status)
     into account from public.integration_connections i where i.id=binding.connection_id and i.organization_id=p_org and i.provider='google_search_console' and i.archived_at is null;
 end if;
 return jsonb_build_object('binding',binding.id,'site',binding.site,'revision',coalesce(binding.revision,0),'account',account,'choices',coalesce(choices,'[]'));
end;$$;
commit;

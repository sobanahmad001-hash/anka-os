begin;
set local lock_timeout = '5s';

-- A project credential has no environment-secret name, so the existing
-- workspace catalogue and link RPC cannot offer it to another engagement.
create table private.project_wordpress_credentials (
  connection_id uuid primary key,
  organization_id uuid not null,
  project_id uuid not null,
  engagement_id uuid not null,
  origin text not null,
  username text not null,
  site_id uuid not null,
  vault_id uuid not null unique,
  foreign key (connection_id, organization_id) references public.integration_connections(id, organization_id),
  foreign key (engagement_id, project_id, organization_id) references public.engagements(id, project_id, organization_id),
  unique (organization_id, project_id, engagement_id, origin)
);
alter table private.project_wordpress_credentials enable row level security;
revoke all on private.project_wordpress_credentials from public, anon, authenticated, service_role;

create function public.save_project_wordpress_credential(
  p_organization_id uuid, p_project_id uuid, p_engagement_id uuid, p_actor_id uuid,
  p_origin text, p_username text, p_password text, p_site_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  old private.project_wordpress_credentials;
  cid uuid := gen_random_uuid();
  sid uuid;
begin
  perform private.website_staging_link_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id,true);
  if p_origin is null or length(p_origin)>500 or p_origin !~ '^https://[a-z0-9.-]+$'
    or p_username is null or length(p_username) not between 1 and 120 or p_username ~ '[:[:cntrl:]]'
    or p_password is null or p_password !~ '^[a-zA-Z0-9]{24}$' or p_site_id is null then
    raise exception 'Valid verified WordPress details required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_engagement_id::text || p_origin,0));
  select * into old from private.project_wordpress_credentials
    where engagement_id=p_engagement_id and project_id=p_project_id and organization_id=p_organization_id and origin=p_origin for update;
  if found then
    if old.site_id <> p_site_id or old.username <> p_username then
      raise exception 'Existing site or account differs' using errcode='40001';
    end if;
    -- Reconnection rotates only this private credential. Preserve target revisions.
    perform private.website_staging_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,old.connection_id);
    perform vault.update_secret(old.vault_id,p_password);
    return old.connection_id;
  end if;

  insert into public.integration_connections(id,organization_id,provider,display_name,base_url,public_config,
    status,last_checked_at,last_check_status,created_by)
    values (cid,p_organization_id,'wordpress',left(substr(p_origin,9),70)||' · '||cid::text,p_origin,
      jsonb_build_object('username',p_username,'project_staging',true),'verified',now(),'passed',p_actor_id);
  select vault.create_secret(p_password) into sid;
  insert into private.project_wordpress_credentials values
    (cid,p_organization_id,p_project_id,p_engagement_id,p_origin,p_username,p_site_id,sid);
  insert into public.integration_connection_departments(connection_id,organization_id,department_id,created_by)
    values (cid,p_organization_id,'development',p_actor_id);
  insert into public.integration_connection_engagements(connection_id,organization_id,engagement_id,department_id,created_by)
    values (cid,p_organization_id,p_engagement_id,'development',p_actor_id);
  perform public.bind_website_staging_target(p_organization_id,p_project_id,p_engagement_id,p_actor_id,cid,p_site_id,p_origin,
    (select updated_at from public.integration_connections where id=cid),gen_random_uuid());
  return cid;
end;
$$;

-- Preserve the original dispatch implementation for previously configured sites.
alter function private.website_staging_connection(uuid,uuid,uuid,uuid,uuid) rename to website_staging_legacy_connection;
create function private.website_staging_connection(o uuid,p uuid,e uuid,a uuid,cid uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  credential private.project_wordpress_credentials;
  connection public.integration_connections;
begin
  select * into credential from private.project_wordpress_credentials where connection_id=cid;
  if not found then return private.website_staging_legacy_connection(o,p,e,a,cid); end if;
  perform private.website_block_actor(o,p,e,a,true);
  if (credential.organization_id,credential.project_id,credential.engagement_id) is distinct from (o,p,e) then
    raise exception 'Project WordPress connection unavailable' using errcode='42501';
  end if;
  select * into connection from public.integration_connections where id=cid and organization_id=o and provider='wordpress'
    and status='verified' and last_check_status='passed' and archived_at is null and secret_name is null
    and base_url=credential.origin and public_config->>'username'=credential.username for share;
  if connection.id is null
    or not exists(select 1 from public.integration_connection_departments where organization_id=o and connection_id=cid and department_id='development')
    or not exists(select 1 from public.integration_connection_engagements where organization_id=o and connection_id=cid and department_id='development' and engagement_id=e) then
    raise exception 'Current project WordPress access required' using errcode='42501';
  end if;
  return jsonb_build_object('id',cid,'base_url',credential.origin,'username',credential.username,'revision',connection.updated_at,
    'display_name',connection.display_name,'project_credential',true,'site_id',credential.site_id);
end;
$$;

create function public.read_project_wordpress_credential(
  p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_connection_id uuid
) returns text language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  perform private.website_staging_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_connection_id);
  select s.decrypted_secret into strict result from private.project_wordpress_credentials c
    join vault.decrypted_secrets s on s.id=c.vault_id
    where c.connection_id=p_connection_id and c.organization_id=p_organization_id and c.project_id=p_project_id and c.engagement_id=p_engagement_id;
  return result;
end;
$$;
revoke all on function private.website_staging_connection(uuid,uuid,uuid,uuid,uuid),
  public.save_project_wordpress_credential(uuid,uuid,uuid,uuid,text,text,text,uuid),
  public.read_project_wordpress_credential(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_project_wordpress_credential(uuid,uuid,uuid,uuid,text,text,text,uuid),
  public.read_project_wordpress_credential(uuid,uuid,uuid,uuid,uuid) to service_role;
-- Scoped RPCs supply project metadata. Keep these rows out of workspace lists.
create policy project_wordpress_metadata_read on public.integration_connections
  as restrictive for select to authenticated using (not (public_config @> '{"project_staging":true}'::jsonb));

create function private.guard_project_wordpress_metadata() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from private.project_wordpress_credentials where connection_id=old.id) then
    raise exception 'Manage this connection in its project' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_project_wordpress_metadata() from public,anon,authenticated,service_role;
create trigger project_wordpress_metadata_guard before update on public.integration_connections
  for each row when (old.public_config @> '{"project_staging":true}'::jsonb)
  execute function private.guard_project_wordpress_metadata();
commit;

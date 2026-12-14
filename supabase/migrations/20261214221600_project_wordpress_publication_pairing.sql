begin;
create table private.project_wordpress_publication_credentials (
  connection_id uuid primary key,
  organization_id uuid not null, project_id uuid not null, engagement_id uuid not null,
  origin text not null, site_id uuid not null, username text not null, vault_id uuid not null unique,
  unique(engagement_id,origin),
  foreign key(connection_id,organization_id) references public.integration_connections(id,organization_id),
  foreign key(engagement_id,project_id,organization_id) references public.engagements(id,project_id,organization_id)
);
alter table private.project_wordpress_publication_credentials enable row level security;
revoke all on private.project_wordpress_publication_credentials from public,anon,authenticated,service_role;

create function private.website_publication_connection(o uuid,p uuid,e uuid,a uuid,cid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cred private.project_wordpress_publication_credentials; c public.integration_connections;
begin
  select * into cred from private.project_wordpress_publication_credentials where connection_id=cid;
  if not found then
    if exists(select from private.project_wordpress_credentials where connection_id=cid) then
      raise exception 'A staging credential cannot authorize publication' using errcode='42501';
    end if;
    return private.website_staging_connection(o,p,e,a,cid);
  end if;
  perform private.website_publication_actor(o,p,e,a);
  if (cred.organization_id,cred.project_id,cred.engagement_id) is distinct from (o,p,e) then raise insufficient_privilege; end if;
  select * into strict c from public.integration_connections where id=cid and organization_id=o and status='verified'
    and provider='wordpress' and archived_at is null and last_check_status='passed' and base_url=cred.origin and secret_name is null
    and public_config @> '{"project_publication":true}' and public_config->>'username'=cred.username for share;
  if not exists(select from public.integration_connection_departments where organization_id=o and connection_id=cid and department_id='development')
    or not exists(select from public.integration_connection_engagements where organization_id=o and connection_id=cid and engagement_id=e and department_id='development')
  then raise insufficient_privilege; end if;
  return jsonb_build_object('id',cid,'base_url',cred.origin,'revision',c.updated_at,'username',cred.username,
    'project_publication',true,'display_name',c.display_name,'site_id',cred.site_id);
end; $$;
revoke all on function private.website_publication_connection(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve the existing origin, site, revision and actor checks for legacy and project-owned connections.
create or replace function public.get_website_publication_target(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_target_id uuid default null,p_connection_id uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare t private.website_publication_targets;c jsonb;
begin
 perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
 if p_target_id is null then
  c:=private.website_publication_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_connection_id);
  return jsonb_build_object('connection',c);
 end if;
 select * into t from private.website_publication_targets where id=p_target_id and organization_id=p_organization_id and project_id=p_project_id and engagement_id=p_engagement_id for share;
 if t.id is null then raise exception 'Exact separately bound production target required' using errcode='42501';end if;
 c:=private.website_publication_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,t.connection_id);
 if t.connection_revision is distinct from (c->>'revision')::timestamptz or t.base_url is distinct from c->>'base_url'
 or t.version_number<>(select max(version_number) from private.website_publication_targets where organization_id=t.organization_id and project_id=t.project_id and connection_id=t.connection_id)
 then raise exception 'Production connection changed; inspect and bind its current exact identity' using errcode='40001';end if;
 return jsonb_build_object('target',to_jsonb(t),'connection',c);
end$$;

create or replace function public.bind_website_publication_target(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_connection_id uuid,p_connection_revision timestamptz,p_identity jsonb,p_confirmed boolean,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;prior private.website_publication_targets;row private.website_publication_targets;digest text;
begin
 perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
 if p_confirmed is distinct from true or p_request_id is null or p_identity is null or jsonb_typeof(p_identity)<>'object' or octet_length(p_identity::text)>2000 then raise exception 'Explicit reviewed production binding required' using errcode='22023';end if;
 if (select count(*) from jsonb_object_keys(p_identity))<>9 or not p_identity?&array['protocol','receiver_version','environment','wordpress_version','php_version','compiler','base_url','site_id','publication_enabled']
 or p_identity->>'receiver_version' is distinct from '1.0.0' or p_identity->>'protocol' is distinct from 'anka-publication-v1' or p_identity->>'environment' is distinct from 'production'
 or p_identity->>'wordpress_version' is distinct from '7.1.3' or coalesce(p_identity->>'php_version','')!~'^8\.3\.[0-9]+$'
 or p_identity->>'compiler' is distinct from 'anka-native-block-v1' or p_identity->'publication_enabled' is distinct from 'true'::jsonb
 or p_identity->>'site_id' is null or p_identity->>'site_id'!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 then raise exception 'Exact enabled production receiver identity required' using errcode='22023';end if;
 c:=private.website_publication_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_connection_id);
 if p_connection_revision is distinct from (c->>'revision')::timestamptz or p_identity->>'base_url' is distinct from c->>'base_url' then raise exception 'Production identity or connection changed' using errcode='40001';end if;
 digest:=encode(sha256(convert_to(jsonb_build_array(p_organization_id,p_project_id,p_engagement_id,p_connection_id,p_connection_revision,p_identity,p_confirmed)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('website-publication-bind-request:'||p_actor_id::text||':'||p_request_id::text,0));
 select * into prior from private.website_publication_targets where created_by=p_actor_id and request_id=p_request_id;
 if found then
  if prior.request_sha256<>digest then raise exception 'Original production binding request has different inputs' using errcode='23505';end if;
  return to_jsonb(prior);
 end if;
 -- Lock exact origin globally, independent of organization or connection ID.
 perform pg_advisory_xact_lock(hashtextextended('website-publication-origin:'||(p_identity->>'base_url'),0));
 perform pg_advisory_xact_lock(hashtextextended('website-publication-site:'||(p_identity->>'site_id'),0));
 if exists(select 1 from private.website_publication_targets x where (x.base_url=p_identity->>'base_url' or x.site_id=(p_identity->>'site_id')::uuid) and (x.organization_id<>p_organization_id or x.project_id<>p_project_id or x.engagement_id<>p_engagement_id)) then raise exception 'Production site already belongs to another retained project binding' using errcode='42501';end if;
 insert into private.website_publication_targets(organization_id,project_id,engagement_id,connection_id,connection_revision,site_id,base_url,version_number,identity,request_id,request_sha256,created_by)
 values(p_organization_id,p_project_id,p_engagement_id,p_connection_id,p_connection_revision,(p_identity->>'site_id')::uuid,p_identity->>'base_url',1+(select coalesce(max(version_number),0) from private.website_publication_targets where organization_id=p_organization_id and project_id=p_project_id and connection_id=p_connection_id),p_identity,p_request_id,digest,p_actor_id) returning * into row;
 return to_jsonb(row);
end$$;

create function public.save_project_wordpress_publication(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,
  p_identity jsonb,p_username text,p_password text) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  o uuid:=p_organization_id; p uuid:=p_project_id; e uuid:=p_engagement_id; actor uuid:=p_actor_id;
  origin text:=p_identity->>'base_url'; site uuid:=(p_identity->>'site_id')::uuid;
  cid uuid:=gen_random_uuid(); cred private.project_wordpress_publication_credentials; target jsonb; rev timestamptz;
begin
  perform private.website_publication_actor(o,p,e,actor);
  if p_identity is null or origin is null or length(origin)>500 or origin!~'^https://[a-z0-9.-]+$'
    or site is null or p_username is null or length(p_username) not between 1 and 120 or p_username~'[:[:cntrl:]]'
    or p_password is null or p_password!~'^[a-zA-Z0-9]{24}$' then raise exception 'Invalid verified publication credential'; end if;
  perform pg_advisory_xact_lock(hashtextextended('live-wordpress:'||e::text||':'||origin,0));
  select * into cred from private.project_wordpress_publication_credentials c where c.engagement_id=e and c.origin=p_identity->>'base_url' for update;
  if found then
    if (cred.organization_id,cred.project_id,cred.site_id,cred.username) is distinct from (o,p,site,p_username) then
      raise exception 'Existing publication credential has a different identity' using errcode='42501';
    end if;
    cid:=cred.connection_id;
    perform private.website_publication_connection(o,p,e,actor,cid);
    select to_jsonb(t) into strict target from private.website_publication_targets t where t.organization_id=o and t.project_id=p
      and t.engagement_id=e and t.connection_id=cid order by t.version_number desc limit 1;
    perform public.get_website_publication_target(o,p,e,actor,(target->>'id')::uuid,null);
    if target->'identity' is distinct from p_identity then raise exception 'Site identity changed. Review the target first.'; end if;
    perform vault.update_secret(cred.vault_id,p_password);
  else
    insert into public.integration_connections(id,organization_id,provider,display_name,base_url,public_config,status,last_checked_at,last_check_status,created_by)
    values (cid,o,'wordpress',left(substr(origin,9),70)||' · live · '||cid::text,origin,jsonb_build_object('username',p_username,'project_publication',true),'verified',now(),'passed',actor)
    returning updated_at into rev;
    insert into private.project_wordpress_publication_credentials(connection_id,organization_id,project_id,engagement_id,origin,site_id,username,vault_id)
    values(cid,o,p,e,origin,site,p_username,vault.create_secret(p_password));
    insert into public.integration_connection_departments(connection_id,organization_id,department_id,created_by) values(cid,o,'development',actor);
    insert into public.integration_connection_engagements(connection_id,organization_id,engagement_id,department_id,created_by) values(cid,o,e,'development',actor);
    target:=public.bind_website_publication_target(o,p,e,actor,cid,rev,p_identity,true,gen_random_uuid());
  end if;
  return jsonb_build_object('project_id',p,'base_url',origin,'site_id',site,'connection_id',cid);
end; $$;

create function public.read_project_wordpress_publication_password(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_connection_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
  perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
  perform private.website_publication_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_connection_id);
  select s.decrypted_secret into strict result from private.project_wordpress_publication_credentials c join vault.decrypted_secrets s on s.id=c.vault_id
    where c.connection_id=p_connection_id and c.organization_id=p_organization_id and c.project_id=p_project_id and c.engagement_id=p_engagement_id;
  return result;
end; $$;
revoke all on function public.save_project_wordpress_publication(uuid,uuid,uuid,uuid,jsonb,text,text),
  public.read_project_wordpress_publication_password(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_project_wordpress_publication(uuid,uuid,uuid,uuid,jsonb,text,text),
  public.read_project_wordpress_publication_password(uuid,uuid,uuid,uuid,uuid) to service_role;
create policy project_wordpress_publication_metadata_read on public.integration_connections as restrictive for select to authenticated
  using (not(public_config @> '{"project_publication":true}'::jsonb));
create function private.guard_live_wordpress_metadata() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.project_wordpress_publication_credentials where connection_id=old.id) then
    raise exception 'Manage this WordPress connection from its project' using errcode='42501';
  end if;
  return new;
end; $$;
revoke all on function private.guard_live_wordpress_metadata() from public,anon,authenticated,service_role;
create trigger project_wordpress_publication_metadata_guard before update on public.integration_connections
 for each row execute function private.guard_live_wordpress_metadata();
commit;

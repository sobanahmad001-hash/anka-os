begin;

-- Each project authorizes one Figma file. Account tokens stay in Vault and
-- are shared across that account's bindings so refreshes use one token.
create table private.figma_authorization_requests (
  state_hash text primary key,
  organization_id uuid not null, project_id uuid not null references public.projects,
  actor_id uuid not null, file_key text not null, binding_revision bigint not null,
  verifier text not null, expires_at timestamptz not null
);
create table private.figma_authorized_accounts (
  provider_user text primary key, vault_id uuid not null unique,
  token_revision bigint not null default 1,
  refresh_until timestamptz
);
create table private.project_figma_authorizations (
  connection_id uuid primary key references public.integration_connections on delete cascade,
  organization_id uuid not null, project_id uuid not null references public.projects on delete cascade,
  file_key text not null, provider_user text not null references private.figma_authorized_accounts,
  unique (organization_id,project_id)
);
alter table private.figma_authorization_requests enable row level security;
alter table private.figma_authorized_accounts enable row level security;
alter table private.project_figma_authorizations enable row level security;
revoke all on private.figma_authorization_requests, private.figma_authorized_accounts, private.project_figma_authorizations from public,anon,authenticated,service_role;

create function public.start_project_figma_authorization(p_org uuid,p_project uuid,p_revision bigint,p_file text,p_state text,p_verifier text)
returns void language plpgsql security definer set search_path='' as $$
declare settings jsonb:=public.work_figma_settings(p_org,p_project);
begin
  if (settings->>'manage')::boolean is not true then raise insufficient_privilege; end if;
  if p_revision is distinct from (settings->>'revision')::bigint then raise serialization_failure; end if;
  if p_file is null or p_file !~ '^[A-Za-z0-9]{1,160}$' or p_state is null or p_state !~ '^[a-f0-9]{64}$'
    or p_verifier is null or p_verifier !~ '^[A-Za-z0-9_-]{43,128}$' then raise invalid_parameter_value; end if;
  delete from private.figma_authorization_requests where expires_at<=now() or (project_id=p_project and actor_id=auth.uid());
  insert into private.figma_authorization_requests values (p_state,p_org,p_project,auth.uid(),p_file,p_revision,p_verifier,now()+interval '10 minutes');
end;$$;

create function public.claim_project_figma_authorization(p_state text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.figma_authorization_requests;
begin
  delete from private.figma_authorization_requests where state_hash=p_state and expires_at>now() returning * into r;
  if not found then raise exception 'Expired authorization'; end if;
  return to_jsonb(r)-'state_hash';
end;$$;

create function public.finish_project_figma_authorization(p_org uuid,p_project uuid,p_actor uuid,p_revision bigint,
  p_file text,p_name text,p_user text,p_token jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare role_name text; old_revision bigint; key_id uuid; cid uuid; old_user text; lock_user text;
begin
  role_name:=private.n1c_require_scope(p_org,p_project,p_actor);
  if not exists(select 1 from public.projects p where p.id=p_project and p.organization_id=p_org and p.archived_at is null
     and (p.owner_id=p_actor or role_name in ('system_owner','operations_admin'))) then raise insufficient_privilege; end if;
  if p_file is null or p_file !~ '^[A-Za-z0-9]{1,160}$' or p_user is null or p_user !~ '^[A-Za-z0-9_-]{1,160}$'
    or p_name is null or p_revision is null or p_revision<0 or coalesce(p_token->>'refresh_token','')=''
    or coalesce(p_token->>'access_token','')='' or (p_token->>'expires_at')::timestamptz is null
    or (p_token->>'expires_at')::timestamptz<=now() then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text,89));
  select revision into old_revision from private.work_figma_files where project_id=p_project;
  if coalesce(old_revision,0) is distinct from p_revision then raise serialization_failure; end if;
  select provider_user into old_user from private.project_figma_authorizations where organization_id=p_org and project_id=p_project;
  for lock_user in select distinct v from unnest(array[p_user,old_user]) v where v is not null order by v loop
    perform pg_advisory_xact_lock(hashtextextended(lock_user,20261214));
  end loop;
  select vault_id into key_id from private.figma_authorized_accounts where provider_user=p_user for update;
  if key_id is null then
    select vault.create_secret(p_token::text) into key_id;
    insert into private.figma_authorized_accounts(provider_user,vault_id) values(p_user,key_id);
  else
    perform vault.update_secret(key_id,p_token::text);
    update private.figma_authorized_accounts set token_revision=token_revision+1,refresh_until=null where provider_user=p_user;
  end if;
  select connection_id into cid from private.project_figma_authorizations where organization_id=p_org and project_id=p_project;
  if cid is null then
    cid:=gen_random_uuid();
    insert into public.integration_connections(id,organization_id,provider,display_name,public_config,status,last_checked_at,last_check_status,created_by)
      values(cid,p_org,'figma','Figma project · '||p_project,jsonb_build_object('file_key',p_file,'file_name',left(p_name,160),'project_id',p_project),'verified',now(),'passed',p_actor);
    insert into private.project_figma_authorizations values(cid,p_org,p_project,p_file,p_user);
  else
    update public.integration_connections set public_config=jsonb_build_object('file_key',p_file,'file_name',left(p_name,160),'project_id',p_project),
      status='verified',last_check_status='passed',last_checked_at=now(),archived_at=null where id=cid and organization_id=p_org;
    update private.project_figma_authorizations set provider_user=p_user,file_key=p_file where connection_id=cid;
  end if;
  insert into private.work_figma_files values(p_project,cid,p_file,p_revision+1) on conflict(project_id) do update set
    connection_id=excluded.connection_id,file_key=excluded.file_key,revision=excluded.revision;
  if old_user is not null and old_user<>p_user then
    delete from private.figma_authorized_accounts a where a.provider_user=old_user
      and not exists(select from private.project_figma_authorizations b where b.provider_user=a.provider_user) returning vault_id into key_id;
    delete from vault.secrets where id=key_id;
  end if;
end;$$;

alter function private.work_figma_choices(uuid,uuid) rename to legacy_work_figma_choices;
create function private.work_figma_choices(p_org uuid,p_project uuid)
returns table(id uuid,name text,file_key text) language sql stable security definer set search_path='' as $$
  select * from private.legacy_work_figma_choices(p_org,p_project)
  union all
  select c.id,coalesce(c.public_config->>'file_name',c.display_name),a.file_key from private.project_figma_authorizations a
  join public.integration_connections c on c.id=a.connection_id and c.organization_id=a.organization_id
  where a.organization_id=p_org and a.project_id=p_project and c.status='verified' and c.archived_at is null
$$;
revoke all on function private.work_figma_choices(uuid,uuid) from public,anon,authenticated,service_role;

create function public.project_figma_token(p_org uuid,p_project uuid,p_connection uuid,p_file text,p_actor uuid,p_force_revision bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare acct private.figma_authorized_accounts; bundle jsonb;
begin
  -- Verified Edge actor, rechecked against current membership and active project.
  perform private.n1c_require_scope(p_org,p_project,p_actor);
  select t.* into acct from private.figma_authorized_accounts t
   join private.project_figma_authorizations a using(provider_user)
   join private.work_figma_files f on f.project_id=a.project_id and f.connection_id=a.connection_id and f.file_key=a.file_key
   join public.integration_connections c on c.organization_id=a.organization_id and c.id=a.connection_id and c.status='verified' and c.archived_at is null
   where a.project_id=p_project and a.organization_id=p_org and a.file_key=p_file and a.connection_id=p_connection for update of t;
  if not found then raise insufficient_privilege; end if;
  select decrypted_secret::jsonb into bundle from vault.decrypted_secrets where id=acct.vault_id;
  if acct.refresh_until>now() then return jsonb_build_object('pending',true); end if;
  if (bundle->>'expires_at')::timestamptz>now()+interval '1 minute' and p_force_revision is distinct from acct.token_revision then
    return jsonb_build_object('access_token',bundle->>'access_token','revision',acct.token_revision);
  end if;
  update private.figma_authorized_accounts set token_revision=token_revision+1,refresh_until=now()+interval '25 seconds' where provider_user=acct.provider_user;
  return jsonb_build_object('refresh_token',bundle->>'refresh_token','revision',acct.token_revision+1,'provider_user',acct.provider_user);
end;$$;

create function public.replace_project_figma_token(p_user text,p_revision bigint,p_token text,p_expires timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare acct private.figma_authorized_accounts; bundle jsonb;
begin
  select * into acct from private.figma_authorized_accounts where provider_user=p_user and token_revision=p_revision and refresh_until is not null for update;
  if not found then raise serialization_failure; end if;
  if coalesce(p_token,'')='' or p_expires is null or p_expires<=now() then raise invalid_parameter_value; end if;
  select decrypted_secret::jsonb into bundle from vault.decrypted_secrets where id=acct.vault_id;
  perform vault.update_secret(acct.vault_id,(bundle||jsonb_build_object('access_token',p_token,'expires_at',p_expires))::text);
  update private.figma_authorized_accounts set refresh_until=null where provider_user=p_user;
end;$$;

create function public.release_project_figma_refresh(p_user text,p_revision bigint)
returns void language sql security definer set search_path='' as $$
  update private.figma_authorized_accounts set refresh_until=null
  where provider_user=p_user and token_revision=p_revision
$$;

-- Disconnect revokes this project's stored authority, not the user's other
-- project bindings. Historical card attachments and imported sources remain.
create or replace function public.set_work_figma_file(p_org uuid,p_project uuid,p_revision bigint,p_connection uuid,p_file text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settings jsonb; old private.project_figma_authorizations; key_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_project::text,89));
  settings:=public.work_figma_settings(p_org,p_project);
  if (settings->>'manage')::boolean is not true then raise insufficient_privilege; end if;
  if (settings->>'revision')::bigint is distinct from p_revision then raise serialization_failure; end if;
  if not ((p_connection is null and p_file is null) or exists(select from private.work_figma_choices(p_org,p_project)
    where id=p_connection and file_key=p_file)) then raise exception 'Design file unavailable'; end if;
  select * into old from private.project_figma_authorizations where organization_id=p_org and project_id=p_project;
  if old.connection_id is not null and old.connection_id is distinct from p_connection then
    perform pg_advisory_xact_lock(hashtextextended(old.provider_user,20261214));
    -- Match token lookup's account lock before removing the grant.
    perform 1 from private.figma_authorized_accounts where provider_user=old.provider_user for update;
    delete from private.project_figma_authorizations where connection_id=old.connection_id;
    update public.integration_connections set status='disconnected',archived_at=now() where id=old.connection_id;
    if not exists(select from private.project_figma_authorizations where provider_user=old.provider_user) then
      delete from private.figma_authorized_accounts where provider_user=old.provider_user returning vault_id into key_id;
      delete from vault.secrets where id=key_id;
    end if;
  end if;
  delete from private.figma_authorization_requests where organization_id=p_org and project_id=p_project;
  insert into private.work_figma_files values(p_project,p_connection,p_file,p_revision+1)
  on conflict(project_id) do update set connection_id=excluded.connection_id,file_key=excluded.file_key,revision=excluded.revision;
  return public.work_figma_settings(p_org,p_project);
end;$$;

revoke all on function public.start_project_figma_authorization(uuid,uuid,bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.start_project_figma_authorization(uuid,uuid,bigint,text,text,text) to authenticated;
revoke all on function public.claim_project_figma_authorization(text), public.finish_project_figma_authorization(uuid,uuid,uuid,bigint,text,text,text,jsonb),
 public.project_figma_token(uuid,uuid,uuid,text,uuid,bigint),public.replace_project_figma_token(text,bigint,text,timestamptz),
 public.release_project_figma_refresh(text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.claim_project_figma_authorization(text), public.finish_project_figma_authorization(uuid,uuid,uuid,bigint,text,text,text,jsonb),
 public.project_figma_token(uuid,uuid,uuid,text,uuid,bigint),public.replace_project_figma_token(text,bigint,text,timestamptz),
 public.release_project_figma_refresh(text,bigint) to service_role;
notify pgrst,'reload schema';
commit;

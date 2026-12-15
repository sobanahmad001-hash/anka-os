-- Validate worker configuration without submitting a prompt or granting access.
create table private.sphere_prep_checks (
 model_id uuid primary key, connection_id uuid not null, model text not null,
 id uuid not null unique default gen_random_uuid(), token uuid not null default gen_random_uuid(),
 requested timestamptz not null default clock_timestamp(), checked timestamptz,
 state text not null default 'checking' check(state in ('checking','configured','disabled','credential','pricing'))
);
alter table private.sphere_prep_checks enable row level security;
revoke all on private.sphere_prep_checks from public, anon, authenticated, anka_design_only, service_role;

create function private.sphere_prep_probe(ref text) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer:=0; item record; chk private.sphere_prep_checks; dispatch bigint;
begin
 if coalesce(ref,'') !~ '^[a-z0-9]{20}$' or not pg_try_advisory_xact_lock(910114,906) then return 0;end if;
 for item in select m.id,m.model_id,c.id as conn from public.context_chat_organization_models m
  join public.integration_connections c on c.id=m.connector_connection_id and c.organization_id=m.organization_id
  join public.organizations o on o.id=m.organization_id and o.status='active'
  left join private.sphere_prep_checks prev on prev.model_id=m.id
  where m.revoked_at is null and c.archived_at is null and c.status='verified' and c.provider='openai'
  and m.model_id in ('gpt-6-luna','gpt-6.1-sol')
  and (prev.requested is null or prev.requested<clock_timestamp()-interval '55 minutes'
      or prev.model<>m.model_id or prev.connection_id<>c.id)
  order by prev.requested nulls first limit 20
 loop
  insert into private.sphere_prep_checks(model_id,connection_id,model)
   values(item.id,item.conn,item.model_id)
   on conflict(model_id) do update set connection_id=excluded.connection_id,model=excluded.model,id=excluded.id,
    token=excluded.token,requested=excluded.requested,checked=null,state='checking' returning * into chk;
  select net.http_post(url:='https://'||ref||'.supabase.co/functions/v1/sphere-prepare',
    body:=jsonb_build_object('job',chk.id,'token',chk.token,'check',true),timeout_milliseconds:=45000) into dispatch;
  if dispatch is null then raise exception 'Configuration check failed';end if;
  n:=n+1;
 end loop;
 return n;
end;$$;
revoke all on function private.sphere_prep_probe(text) from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_prep_check(p_job uuid,p_token uuid,p_action text,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare chk private.sphere_prep_checks; credential text;
begin
 if auth.role() is distinct from 'service_role' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select * into chk from private.sphere_prep_checks where id=p_job and token=p_token and state='checking'
 and requested>clock_timestamp()-interval '3 minutes' for update;
 if not found then raise insufficient_privilege;end if;
 select c.secret_name into credential from public.context_chat_organization_models m
 join public.integration_connections c on c.id=m.connector_connection_id and c.organization_id=m.organization_id
 where m.id=chk.model_id and m.model_id=chk.model and m.revoked_at is null and c.id=chk.connection_id
 and m.model_id in ('gpt-6-luna','gpt-6.1-sol') and c.archived_at is null and c.provider='openai' and c.status='verified';
 if not found then raise insufficient_privilege;end if;
 if p_action='open' then return jsonb_build_object('status','check','key_name',credential,'model',chk.model);end if;
 if p_action='finish' and p_input->>'status' in ('configured','disabled','credential','pricing') then
   update private.sphere_prep_checks set state=p_input->>'status',checked=clock_timestamp(),token=gen_random_uuid() where id=p_job;
   return '{"status":"ok"}'::jsonb;
 end if;
 raise invalid_parameter_value;
end;$$;
revoke all on function public.sphere_prep_check(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_prep_check(uuid,uuid,text,jsonb) to service_role;

-- A one-draft trial consumes its single attempt at claim even if the provider outcome is uncertain.
alter table private.sphere_prep_policy add column single_draft boolean not null default false;
create function private.sphere_prep_used(p_policy uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from private.sphere_prep_jobs j where j.policy_id=p_policy and j.claim_id is not null)
$$;
revoke all on function private.sphere_prep_used(uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_prep_readiness(p uuid,org uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'active',exists(select from public.projects where id=p and organization_id=org and archived_at is null and status='active'),
  'manager',exists(select from private.active_team_managers m where m.organization_id=org and private.bound_marketing_manager(org,p,m.user_id)),
  'writer',exists(select from private.team_copy_owners(org,p) w join auth.users u on u.id=w.id
   where to_jsonb(u)->>'deleted_at' is null and coalesce((to_jsonb(u)->>'banned_until')::timestamptz<=now(),true)),
  'scope',exists(select from public.project_service_scopes where project_id=p and organization_id=org and status='active'),
  'checks',coalesce((select jsonb_object_agg(m.id::text,jsonb_build_object('updated',coalesce(h.checked,h.requested),
     'status',case when h.id is null then 'pending' when h.requested<now()-interval '90 minutes' then 'overdue'
       when h.checked is null and h.requested<now()-interval '3 minutes' then 'overdue' else h.state end))
    from public.context_chat_organization_models m join private.sphere_prep_checks h
     on h.model_id=m.id and h.model=m.model_id and h.connection_id=m.connector_connection_id
    where m.organization_id=org and m.revoked_at is null),'{}'::jsonb))
$$;
revoke all on function private.sphere_prep_readiness(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Extend scoped functions in place. Abort on a changed contract. Preserve ACLs, dispatch and budget checks.
do $migration$
declare src text; anchor text;
begin
 src:=pg_get_functiondef('public.sphere_prepare(uuid,text,jsonb)'::regprocedure);
 anchor:='returning * into rule;';
 if position(anchor in src)=0 or position('''spent'',total,' in src)=0 then raise exception 'Check preparation policy version';end if;
 src:=replace(src,anchor,anchor||$patch$
   if p_input->'single_draft'='true'::jsonb then
    update private.sphere_prep_policy set single_draft=true where id=rule.id returning * into rule;
   end if;$patch$);
 src:=replace(src,'''spent'',total,',$patch$'spent',total,
   'readiness',private.sphere_prep_readiness(p_project,org),
   'trial_used',rule.single_draft and private.sphere_prep_used(rule.id),$patch$);
 execute src;
 src:=pg_get_functiondef('private.sphere_prepare_tick(text)'::regprocedure);
 anchor:='if (select coalesce(sum(coalesce(j.cost,j.ceiling)),0)';
 if position(anchor in src)=0 then raise exception 'Check preparation scheduler version';end if;
 src:=replace(src,anchor,$patch$if rule.single_draft and private.sphere_prep_used(rule.id) then
    update private.sphere_prep_policy set issue='Single attempt used. Stop this policy before authorizing more work.' where id=rule.id;
    continue;
   end if;
   $patch$||anchor);
 execute src;
 src:=pg_get_functiondef('public.sphere_prep_worker(uuid,uuid,text,jsonb)'::regprocedure);
 anchor:='max_cost:=(p_input->>''maximum'')::bigint;';
 if position(anchor in src)=0 then raise exception 'Check preparation claim version';end if;
 src:=replace(src,anchor,$patch$if rule.single_draft and private.sphere_prep_used(rule.id) then
     update private.sphere_prep_jobs set state='stale',reason='Single attempt used.',updated=clock_timestamp() where id=job.id;
     return jsonb_build_object('status','closed');
   end if;
   $patch$||anchor);
 execute src;
end;$migration$;
do $schedule$
declare ref text:=current_setting('app.settings.project_ref',true);
begin
 if to_regnamespace('cron') is not null and coalesce(ref,'') ~ '^[a-z0-9]{20}$' then
  perform cron.schedule('sphere-preparation-check','17 * * * *',format('select private.sphere_prep_probe(%L);',ref));
 end if;
end;$schedule$;
notify pgrst,'reload schema';

create table sales_private.hunter_connections(org_id uuid primary key references public.organizations, secret uuid not null, manager uuid not null, checked_at timestamptz not null default now());
create table sales_private.hunter_jobs(
 prospect uuid references sales_private.prospects, revision int, manager uuid not null,
 kind text not null, started timestamptz not null default now(), outcome text not null default 'pending', primary key(prospect,revision)
);
alter table sales_private.hunter_connections enable row level security;
alter table sales_private.hunter_jobs enable row level security;
revoke all on sales_private.hunter_connections,sales_private.hunter_jobs from public,anon,authenticated,anka_sales_only;
create function public.sales_hunter_service(org uuid,actor uuid,op text,input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare vault_id uuid; credential text; p sales_private.prospects; job text;
begin
 if not exists(select from sales_private.invitations where organization_id=org and user_id=actor and access_level='manager')
 then raise exception 'Manager required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'hunter',0));
 select h.secret into vault_id from sales_private.hunter_connections h where h.org_id=org;
 if op='status' then return jsonb_build_object('connected',vault_id is not null);end if;
 if op='connect' and length(trim(input->>'key')) between 12 and 256 then
  if vault_id is null then
   vault_id=vault.create_secret(input->>'key');
   insert into sales_private.hunter_connections(org_id,secret,manager) values(org,vault_id,actor);
  else
   perform vault.update_secret(vault_id,input->>'key');
   update sales_private.hunter_connections set manager=actor,checked_at=now() where org_id=org;
  end if;
  return '{"connected":true}';
 end if;
 if op='finish' then
  update sales_private.hunter_jobs j set outcome=left(input->>'outcome',60) where j.manager=actor and j.prospect=(input->>'id')::uuid
  and j.revision=(input->>'revision')::int and j.outcome='pending' and exists(select from sales_private.prospects q where q.id=j.prospect and q.org_id=org);
  return '{}';
 end if;
 select decrypted_secret into credential from vault.decrypted_secrets where id=vault_id;
 if credential is null then raise exception 'Connect Hunter first';end if;
 if op='account' then return jsonb_build_object('key',credential);end if;
 if op in ('preview','reserve') then
  select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(input->>'id')::uuid for update;
  if p.state not in ('review','ready') or p.revision is distinct from (input->>'revision')::int or p.person ? 'verified_email'
   or sales_private.prospect_blocked(p.person) or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact'
      and sales_private.prospect_keys(r.details) && p.match_keys)
   then raise exception 'Ineligible prospect';end if;
  if p.person ? 'public_email' then job='verify';
  elsif p.person ? 'website' and (p.person ? 'owner' or p.person ? 'name') then job='find';
  else raise exception 'Email or name and website required';end if;
  if exists(select from sales_private.hunter_jobs j where j.prospect=p.id and j.revision=p.revision)
  then raise exception 'Already requested for this revision';end if;
  if op='reserve' then
   if input->>'kind' is distinct from job then raise exception 'Review lookup type';end if;
   insert into sales_private.hunter_jobs(prospect,revision,manager,kind) values(p.id,p.revision,actor,job);
  end if;
  return jsonb_build_object('kind',job,'person',p.person);
 end if;
 raise exception 'Unknown request';
end $$;
revoke all on function public.sales_hunter_service(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_hunter_service(uuid,uuid,text,jsonb) to service_role;

create table sales_private.apify_connections(org_id uuid primary key references public.organizations,secret uuid not null,manager uuid not null);
create table sales_private.apify_jobs(org_id uuid not null,request_id uuid not null,actor uuid not null,criteria jsonb not null,run_id text unique,started timestamptz not null default now(),primary key(org_id,request_id));
alter table sales_private.apify_connections enable row level security;
alter table sales_private.apify_jobs enable row level security;
revoke all on sales_private.apify_connections,sales_private.apify_jobs from public,anon,authenticated,anka_sales_only;
create function public.sales_apify_service(org uuid,actor uuid,op text,input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare vault_id uuid; credential text; job sales_private.apify_jobs; req uuid=(input->>'request_id')::uuid;
begin
 if not exists(select from sales_private.invitations where organization_id=org and user_id=actor and access_level='manager')
 then raise exception 'Manager required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'apify',0));
 select h.secret into vault_id from sales_private.apify_connections h where h.org_id=org;
 if op='status' then return jsonb_build_object('connected',vault_id is not null);end if;
 if op='connect' and length(trim(input->>'token')) between 12 and 512 then
  if vault_id is null then
   vault_id=vault.create_secret(input->>'token');
   insert into sales_private.apify_connections values(org,vault_id,actor);
  else
   perform vault.update_secret(vault_id,input->>'token');
   update sales_private.apify_connections set manager=actor where org_id=org;
  end if;
  return '{"connected":true}';
 end if;
 select decrypted_secret into credential from vault.decrypted_secrets where id=vault_id;
 if credential is null then raise exception 'Connect Apify first';end if;
 if op='pilot' then
  insert into sales_private.apify_jobs(org_id,request_id,actor,criteria,run_id)
  values(org,'7a72c1a5-699e-4bab-96f4-0787fe7dd43f',actor,'{"state":"TX","city":"Austin","industry":"HVAC","limit":100}','szKWKtDtVHh2h230D')
  on conflict(org_id,request_id) do nothing;
  return '{"request_id":"7a72c1a5-699e-4bab-96f4-0787fe7dd43f"}';
 end if;
 if op='reserve' and jsonb_typeof(input->'criteria')='object' and req<>'7a72c1a5-699e-4bab-96f4-0787fe7dd43f'::uuid then
  insert into sales_private.apify_jobs(org_id,request_id,actor,criteria) values(org,req,actor,input->'criteria');
  return jsonb_build_object('token',credential);
 end if;
 select * into strict job from sales_private.apify_jobs j where j.org_id=org and j.request_id=req;
 if op='bind' and job.run_id is null and job.actor=actor and length(input->>'runId') between 1 and 128 then
  update sales_private.apify_jobs j set run_id=input->>'runId',criteria=coalesce(input->'criteria',job.criteria)
   where j.org_id=org and j.request_id=req;
  return '{"saved":true}';
 end if;
 if op='read' and job.run_id is not null then
  return jsonb_build_object('token',credential,'runId',job.run_id,'criteria',job.criteria);
 end if;
 raise exception 'Unknown or incomplete request';
end $$;
revoke all on function public.sales_apify_service(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_apify_service(uuid,uuid,text,jsonb) to service_role;

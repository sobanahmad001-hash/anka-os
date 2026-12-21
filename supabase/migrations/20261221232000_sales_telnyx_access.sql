-- Use the existing Sales role resolver for both invited and internal staff.
-- It checks disabled accounts, paused invitations and active team membership.
create or replace function sales_private.voice_allowed(company uuid,who uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from sales_private.voice_route v
   where v.org=company and v.enabled
   and sales_private.callhippo_role(company,who) in ('rep','manager','admin'))
$$;

create or replace function public.sales_voice_route(company uuid,target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); level_name text; dest text;
begin
 if actor is null or auth.jwt()->>'client_id' is not null
    or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only')
    or not sales_private.voice_allowed(company,actor) then return null; end if;
 level_name=public.sales_role(company);
 if coalesce(level_name,'') not in ('rep','manager','admin') then return null; end if;
 if target is not null then
  if not exists(select 1 from public.sales_records r
   where r.organization_id=company and r.id=target and r.kind='contact' and not r.archived
     and (r.owner_id=actor or level_name in ('manager','admin'))) then return null; end if;
  -- Current Sales board applies contact preferences, shared numbers and other blocks.
  dest=public.sales_checked_phone(target);
  if dest is null or dest !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then raise exception 'Requires a US number'; end if;
 end if;
 return jsonb_build_object('provider','Telnyx','destination',dest);
end $$;

-- The service initializes a private device only after an authorized contact check.
-- Concurrent sessions keep the first identity. A stored device grants no access.
create or replace function public.sales_voice_endpoint(company uuid,who uuid,identity_id text default null,username text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not sales_private.voice_allowed(company,who) then return null; end if;
 insert into sales_private.voice_endpoints(org,agent) values(company,who)
 on conflict (org,agent) do nothing;
 if identity_id is not null and username is not null then
  update sales_private.voice_endpoints set credential=identity_id,sip_user=username
   where org=company and agent=who and credential is null;
 end if;
 select jsonb_build_object('credential',e.credential,'username',e.sip_user,'pilot',v.agent=e.agent)
 into result from sales_private.voice_endpoints e join sales_private.voice_route v on v.org=e.org
 where e.org=company and e.agent=who;
 return result;
end $$;

revoke all on function sales_private.voice_allowed(uuid,uuid),public.sales_voice_endpoint(uuid,uuid,text,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_voice_endpoint(uuid,uuid,text,text) to service_role;
revoke all on function public.sales_voice_route(uuid,uuid) from public,anon;
grant execute on function public.sales_voice_route(uuid,uuid) to authenticated,anka_sales_only;

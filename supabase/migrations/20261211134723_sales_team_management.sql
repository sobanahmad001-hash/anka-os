-- A paused agent retains the Sales-only JWT and all history, but no live CRM role.
alter table sales_private.invitations drop constraint invitations_access_level_check;
alter table sales_private.invitations add constraint invitations_access_level_check
 check (access_level in ('rep','manager','paused'));

create or replace function public.sales_invited_role(org uuid) returns text
language sql stable security definer set search_path='' as $$
 select i.access_level from sales_private.invitations i
 where i.organization_id=org and i.user_id=auth.uid() and i.access_level in ('manager','rep')
$$;

create table sales_private.agent_changes(
 id bigint generated always as identity primary key,
 organization_id uuid not null, actor uuid not null, agent uuid not null,
 action text not null check(action in ('pause','restore')), changed_at timestamptz not null default now()
);
alter table sales_private.agent_changes enable row level security;
revoke all on sales_private.agent_changes from public,anon,authenticated,anka_sales_only;

create function public.sales_set_agent_access(org uuid, agent uuid, enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.sales_invited_role(org) is distinct from 'manager' or agent=auth.uid() or enabled is null
 then raise exception 'Sales manager required'; end if;
 update sales_private.invitations i set access_level=case when enabled then 'rep' else 'paused' end
 where i.organization_id=org and i.user_id=agent
 and i.access_level=case when enabled then 'paused' else 'rep' end;
 if not found then raise exception 'Agent status changed or unavailable. Refresh Team.'; end if;
 insert into sales_private.agent_changes(organization_id,actor,agent,action)
 values(org,auth.uid(),agent,case when enabled then 'restore' else 'pause' end);
end $$;
revoke all on function public.sales_set_agent_access(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.sales_set_agent_access(uuid,uuid,boolean) to anka_sales_only;

create function public.sales_team_roster(org uuid)
returns table(agent_id uuid, agent_name text, email text, status text, added bigint, assigned bigint, calls bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required'; end if;
 return query
 with roster as (
  select i.user_id,i.email as address,i.access_level
  from sales_private.invitations i where i.organization_id=org and i.access_level in ('rep','paused')
   and (i.user_id is not null or i.expires_at>now())
  union all
  select a.user_id,u.email::text,'member' from public.sales_access a
   join public.organization_memberships m using(organization_id,user_id)
   join auth.users u on u.id=a.user_id
   where a.organization_id=org and a.access_level='rep' and m.status='active' and m.member_kind='team'
    and not exists(select from sales_private.invitations i where i.user_id=a.user_id)
 ), contacts as (
  select r.created_by,r.owner_id from public.sales_records r
   where r.organization_id=org and r.kind='contact' and not r.archived
 ), logged as (
  select x.author_id,count(*) as n from public.sales_activities x
   join public.sales_records r on r.id=x.record_id
   where r.organization_id=org and r.kind='contact' and x.kind='Call' group by x.author_id
 )
 select t.user_id,coalesce(nullif(trim(p.full_name),''),split_part(t.address,'@',1))::text,t.address,
  case when t.access_level='paused' then 'paused' when t.access_level='member' then 'organization'
       when t.user_id is null then 'reserved' when u.last_sign_in_at is null then 'invited' else 'active' end,
  coalesce(c.n,0),coalesce(o.n,0),coalesce(l.n,0)
 from roster t left join auth.users u on u.id=t.user_id left join public.profiles p on p.id=t.user_id
 left join (select created_by,count(*) n from contacts group by created_by) c on c.created_by=t.user_id
 left join (select owner_id,count(*) n from contacts group by owner_id) o on o.owner_id=t.user_id
 left join logged l on l.author_id=t.user_id order by 2,3;
end $$;
revoke all on function public.sales_team_roster(uuid) from public,anon,authenticated;
grant execute on function public.sales_team_roster(uuid) to anka_sales_only;

-- The Edge handler verifies the caller. No invitation nonce is returned to a browser.
create function public.sales_prepare_agent(org uuid, actor uuid, address text)
returns uuid language plpgsql security definer set search_path='' as $$
declare nonce uuid;
begin
 if not exists(select from sales_private.invitations i where i.organization_id=org
    and i.user_id=actor and i.access_level='manager') then raise exception 'Sales manager required'; end if;
 address=lower(trim(address));
 if address is null or length(address)>254 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
 or exists(select from auth.users u where lower(u.email)=address) then raise exception 'New agent email required'; end if;
 insert into sales_private.invitations(organization_id,email,access_level,invited_by)
 values(org,address,'rep',actor)
 on conflict(email) do update set invitation_nonce=excluded.invitation_nonce,invited_by=excluded.invited_by,
 expires_at=now()+interval '24 hours'
 where invitations.user_id is null and invitations.access_level='rep' and invitations.organization_id=org
 and invitations.expires_at<=now() returning invitation_nonce into nonce;
 if not found then raise exception 'Invitation already exists'; end if;
 return nonce;
end $$;
revoke all on function public.sales_prepare_agent(uuid,uuid,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_prepare_agent(uuid,uuid,text) to service_role;

create function public.sales_release_agent_reservation(org uuid, actor uuid, nonce uuid)
returns void language sql security definer set search_path='' as $$
 delete from sales_private.invitations i where i.organization_id=org and i.invited_by=actor
 and i.invitation_nonce=nonce and i.user_id is null and i.access_level='rep'
$$;
revoke all on function public.sales_release_agent_reservation(uuid,uuid,uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_release_agent_reservation(uuid,uuid,uuid) to service_role;

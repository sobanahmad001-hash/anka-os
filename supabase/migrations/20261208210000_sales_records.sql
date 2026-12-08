-- Sales access is granted by an organization administrator to named team members.
create table public.sales_access (
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references auth.users(id),
  access_level text not null check (access_level in ('rep','reader')),
  primary key (organization_id, user_id)
);
alter table public.sales_access enable row level security;
create function public.sales_admin(org uuid) returns boolean language sql stable security invoker set search_path='' as $$
  select public.is_team_organization_member(org) and public.has_organization_role(org,array['system_owner','operations_admin'])
$$;
create policy sales_access_self on public.sales_access for select to authenticated using (user_id=auth.uid() or public.sales_admin(organization_id));
create policy sales_access_manage on public.sales_access for all to authenticated using (public.sales_admin(organization_id)) with check (public.sales_admin(organization_id));
grant select,insert,update,delete on public.sales_access to authenticated;

create table public.sales_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  kind text not null check(kind in ('contact','company','deal')),
  name text not null check(length(trim(name)) between 1 and 300),
  owner_id uuid not null default auth.uid() references auth.users(id),
  visibility text not null default 'private' check (visibility in ('private','team')),
  details jsonb not null default '{}' check(jsonb_typeof(details)='object'),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sales_records_listing on public.sales_records(organization_id,kind,archived,name,id);
alter table public.sales_records enable row level security;
create function public.sales_role(org uuid) returns text language sql stable security invoker set search_path='' as $$
  select case when public.sales_admin(org) then 'admin' when public.is_team_organization_member(org) then
    (select access_level from public.sales_access where organization_id=org and user_id=auth.uid()) end
$$;
create policy sales_read on public.sales_records for select to authenticated using (
  public.sales_role(organization_id)='admin' or
  (public.sales_role(organization_id) in ('rep','reader') and (owner_id=auth.uid() or visibility='team'))
);
create policy sales_create on public.sales_records for insert to authenticated with check (
  public.sales_role(organization_id)='admin' or (public.sales_role(organization_id)='rep' and owner_id=auth.uid())
);
create policy sales_edit on public.sales_records for update to authenticated using (
  public.sales_role(organization_id)='admin' or (public.sales_role(organization_id)='rep' and owner_id=auth.uid())
) with check (
  public.sales_role(organization_id)='admin' or (public.sales_role(organization_id)='rep' and owner_id=auth.uid())
);
revoke all on public.sales_records from public,anon,authenticated;
grant select on public.sales_records to authenticated;
grant insert(organization_id,kind,name,owner_id,visibility,details),update(name,owner_id,visibility,details,archived) on public.sales_records to authenticated;

create function public.sales_check_record() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.organization_memberships where organization_id=new.organization_id and user_id=new.owner_id and status='active' and member_kind='team') then
    raise exception 'Choose an active team member';
  end if;
  new.updated_at=clock_timestamp();
  return new;
end $$;
create trigger sales_check_record before insert or update on public.sales_records for each row execute function public.sales_check_record();
revoke all on function public.sales_check_record() from public;

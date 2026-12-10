create schema if not exists sales_private;
revoke all on schema sales_private from public, anon, authenticated, anka_sales_only;
create table sales_private.invitations (
  organization_id uuid not null references public.organizations(id),
  email text primary key,
  invitation_nonce uuid not null default gen_random_uuid(),
  access_level text not null check (access_level in ('rep','manager')),
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null default now() + interval '24 hours',
  user_id uuid unique references auth.users(id)
);
-- A reservation must be made before Auth creates the user. An ordinary signup
-- cannot consume it. Never convert an existing unrestricted login in place.
create function sales_private.scope_invited_user() returns trigger
language plpgsql security definer set search_path='' as $$
declare reserved sales_private.invitations%rowtype;
begin
  select * into reserved from sales_private.invitations
    where email=lower(trim(new.email)) and user_id is null and expires_at>now() for update;
  if found then
    if new.raw_user_meta_data->>'sales_invitation' is distinct from reserved.invitation_nonce::text then raise exception 'Use the Sales invitation to sign in'; end if;
    new.raw_app_meta_data=coalesce(new.raw_app_meta_data,'{}'::jsonb)
      || jsonb_build_object('workspace_scope','sales');
  elsif new.raw_user_meta_data ? 'sales_invitation' then
    raise exception 'Active Sales invitation required';
  end if;
  return new;
end $$;
revoke all on function sales_private.scope_invited_user() from public;
create trigger scope_reserved_sales_invite before insert on auth.users
 for each row execute function sales_private.scope_invited_user();

create function sales_private.bind_invited_user() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.raw_app_meta_data->>'workspace_scope'='sales' then
    update sales_private.invitations set user_id=new.id
      where email=lower(trim(new.email)) and user_id is null and expires_at>now();
    if not found then raise exception 'Active Sales invitation required'; end if;
  end if;
  return new;
end $$;
revoke all on function sales_private.bind_invited_user() from public;
create trigger bind_reserved_sales_invite after insert on auth.users
 for each row execute function sales_private.bind_invited_user();

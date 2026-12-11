-- Only show unclaimed Sales accounts. An expired email link does not remove
-- the binding to the original user. Never expose an invitation nonce or token.
create function public.sales_pending_invitations(org uuid)
returns table(member_id uuid, email text, access_level text, last_sent timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare is_admin boolean := coalesce(public.sales_admin(org),false);
begin
 if not is_admin and public.sales_invited_role(org) is distinct from 'manager' then
   raise exception 'Sales manager or organization administrator required' using errcode='42501';
 end if;
 return query
 select i.user_id, i.email::text, i.access_level::text,
   greatest(u.invited_at,u.confirmation_sent_at,u.recovery_sent_at)
 from sales_private.invitations i join auth.users u on u.id=i.user_id
 where i.organization_id=org and (i.access_level='rep' or (is_admin and i.access_level='manager'))
   and lower(u.email)=i.email and u.raw_app_meta_data->>'workspace_scope'='sales'
   and u.invited_at is not null and u.email_confirmed_at is null and u.last_sign_in_at is null
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 order by i.email;
end $$;
revoke all on function public.sales_pending_invitations(uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_pending_invitations(uuid) to authenticated,anka_sales_only;

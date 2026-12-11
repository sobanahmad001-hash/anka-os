CREATE OR REPLACE FUNCTION public.sales_reserve_invitation(org uuid, address text, level text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare nonce uuid;
begin
 if public.sales_admin(org) is not true then raise exception 'Organization administrator required'; end if;
 if level is null or level not in ('rep','manager') or address is null or length(address)>254
 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then raise exception 'Valid email and Sales role required'; end if;
 if exists(select from auth.users where lower(email)=lower(trim(address))) then raise exception 'This address already has an account'; end if;
 insert into sales_private.invitations(organization_id,email,access_level,invited_by)
 values(org,lower(trim(address)),level,auth.uid())
 on conflict(email) do update set invitation_nonce=excluded.invitation_nonce,access_level=excluded.access_level,invited_by=excluded.invited_by,expires_at=now()+interval '24 hours'
 where invitations.user_id is null and invitations.organization_id=excluded.organization_id and (
   invitations.expires_at<=now() or
   (invitations.invited_by=auth.uid() and invitations.access_level=excluded.access_level
    and invitations.expires_at<=now()+interval '23 hours 59 minutes')
 ) returning invitation_nonce into nonce;
 if not found then raise exception 'An invitation already exists'; end if;
return nonce;
end $function$
;

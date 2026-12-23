-- Read-only review. The private HRM service is the only consumer of candidate addresses.
set local lock_timeout='4s';
create function private.people_hrm_caller() returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is null and auth.jwt()->>'client_id' is null and private.people_org() is not null
 and exists(select from private.people_connectors c where c.source='hrm'
  and c.digest=sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-anka-people','UTF8')))
$$;
create function private.people_reps() returns table(target uuid,address text)
language sql stable security definer set search_path='' as $$
 select i.user_id,i.email from sales_private.invitations i join auth.users u on u.id=i.user_id
 where i.organization_id=private.people_org() and i.access_level='rep' and u.deleted_at is null
 and u.email_confirmed_at is not null and u.last_sign_in_at is not null
 and (u.banned_until is null or u.banned_until<=now()) and u.raw_app_meta_data->>'workspace_scope'='sales'
 and i.email=lower(btrim(u.email)) and not exists(select from public.organization_memberships m
 where m.organization_id=i.organization_id and m.user_id=i.user_id and m.status is distinct from 'active')
$$;
create function public.people_sales_review() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if private.people_hrm_caller() is not true then raise insufficient_privilege; end if;
 return jsonb_build_object('enabled',false,'candidates',coalesce((select jsonb_agg(to_jsonb(r))
 from private.people_reps() r where not exists(select from private.people_links l
 where l.source='hrm' and l.kind='account' and l.target=r.target)),'[]'::jsonb));
end $$;
revoke all on function private.people_hrm_caller(),private.people_reps(),public.people_sales_review() from public,anon,authenticated,anka_design_only,anka_sales_only;
grant execute on function public.people_sales_review() to anon;

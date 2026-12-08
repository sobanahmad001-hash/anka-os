create function public.sales_team(org uuid) returns table(user_id uuid,name text,access_level text)
language sql stable security definer set search_path='' as $$
 select m.user_id,coalesce(nullif(trim(p.full_name),''),m.user_id::text),
 case when m.role in ('system_owner','operations_admin') then 'admin' else coalesce(a.access_level,'none') end
 from public.organization_memberships m left join public.profiles p on p.id=m.user_id
 left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=org and m.status='active' and m.member_kind='team' and public.sales_role(org) is not null
 and (public.sales_admin(org) or a.access_level is not null or m.role in ('system_owner','operations_admin'))
 order by 2,m.user_id
$$;
revoke all on function public.sales_team(uuid) from public,anon;
grant execute on function public.sales_team(uuid) to authenticated;
create function public.sales_set_access(org uuid,member uuid,level text) returns void language plpgsql security invoker set search_path='' as $$
begin
 if not public.sales_admin(org) then raise exception 'Organization administrator required';end if;
 if not exists(select from public.organization_memberships m where m.organization_id=org and m.user_id=member and m.status='active' and m.member_kind='team' and m.role not in ('system_owner','operations_admin')) then raise exception 'Select an active non-administrator team member';end if;
 if level='none' then delete from public.sales_access where organization_id=org and user_id=member;
 else insert into public.sales_access values(org,member,level) on conflict(organization_id,user_id) do update set access_level=excluded.access_level;
 end if;
end $$;
revoke all on function public.sales_set_access(uuid,uuid,text) from public,anon;
grant execute on function public.sales_set_access(uuid,uuid,text) to authenticated;

-- A business scope uses a stable pipeline ID, never the display name.
-- No seed grants. Existing reps can continue booking with a manager.
create table sales_private.business_grants (
  org uuid not null references public.organizations(id),
  pipeline uuid not null references public.sales_pipelines(id) on delete cascade,
  member uuid not null references auth.users(id) on delete cascade,
  rights text[] not null,
  revision bigint not null default 1,
  changed_by uuid not null,
  changed_at timestamptz not null default clock_timestamp(),
  primary key (org,pipeline,member),
  check (rights <@ array['manage','discovery','pricing','proposal','negotiation','close','handoff'])
);
create table sales_private.business_history (
  org uuid not null, pipeline uuid not null, member uuid not null,
  actor uuid, before_rights text[], after_rights text[], revision bigint not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table sales_private.business_grants enable row level security;
alter table sales_private.business_history enable row level security;
revoke all on sales_private.business_grants,sales_private.business_history from public,anon,authenticated,anka_sales_only;
alter table sales_private.sales_meetings add column business_pipeline uuid references public.sales_pipelines(id);
alter table sales_private.sales_meetings add column handoff_requested_at timestamptz;

-- Standard Sales identity covers invited users and organization staff.
-- Leave and stale HR data suspend elevated operations, never create grants.
create function sales_private.business_role(o uuid, u uuid) returns text
language sql stable security definer set search_path='' as $$
 select sales_private.callhippo_role(o,u)
 where exists(select from public.organizations where id=o and status='active')
 and exists(select from auth.users where id=u and last_sign_in_at is not null)
 and not exists(select from public.organization_memberships
                where organization_id=o and user_id=u and member_kind='team' and status is distinct from 'active')
 and (o is distinct from private.people_org()
      or private.people_availability(u) in ('available','partial','unlinked'))
$$;

create function sales_private.business_rights(o uuid, pipeline_id uuid, u uuid) returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce((
  select g.rights from sales_private.business_grants g
  join public.sales_pipelines p on p.id=g.pipeline and p.organization_id=g.org
  where g.org=o and g.pipeline=pipeline_id and g.member=u
  and sales_private.business_role(o,u)=case when 'manage'=any(g.rights) then 'manager' else 'rep' end
 ),'{}'::text[])
$$;

create function sales_private.business_admin(o uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(public.has_organization_role(o,array['system_owner']) and
  public.sales_role(o)='admin' and sales_private.business_role(o,auth.uid())='admin',false)
$$;

create function sales_private.business_audit() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into sales_private.business_history(org,pipeline,member,actor,before_rights,after_rights,revision)
 values(coalesce(new.org,old.org),coalesce(new.pipeline,old.pipeline),coalesce(new.member,old.member),
         auth.uid(),old.rights,new.rights,coalesce(new.revision,old.revision));
 return null;
end $$;
create trigger business_audit after insert or update or delete on sales_private.business_grants
 for each row execute function sales_private.business_audit();

-- Invalidate even when a paused account is restored or a designation changes back.
create function sales_private.reset_business_rights() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.organization_id is not distinct from new.organization_id
    and old.user_id is not distinct from new.user_id then
   if tg_table_name='organization_memberships' then
    if (old.status,old.role,old.member_kind) is not distinct from (new.status,new.role,new.member_kind) then return null; end if;
   elsif old.access_level is not distinct from new.access_level then return null;
   end if;
 end if;
 update sales_private.business_grants set rights='{}',revision=revision+1,changed_at=clock_timestamp(),changed_by=coalesce(auth.uid(),old.user_id)
 where org=old.organization_id and member=old.user_id and cardinality(rights)>0;
 return null;
end $$;
create trigger business_invitation_reset after update of access_level,user_id,organization_id or delete on sales_private.invitations
 for each row execute function sales_private.reset_business_rights();
create trigger business_access_reset after update of access_level,user_id,organization_id or delete on public.sales_access
 for each row execute function sales_private.reset_business_rights();
create trigger business_staff_reset after update of status,role,member_kind,user_id,organization_id or delete on public.organization_memberships
 for each row execute function sales_private.reset_business_rights();

create function public.sales_business_team(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 owner_mode boolean=sales_private.business_admin(org);
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or
   coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
   or not (owner_mode or coalesce(sales_private.business_role(org,auth.uid())='manager',false))
 then raise insufficient_privilege; end if;
 return jsonb_build_object('owner',owner_mode,'pipelines',coalesce((
  select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'members',(
   select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'role',a.level,
    'eligible',sales_private.business_role($1,a.id) is not null,
    'unlinked',case when $1=private.people_org() then private.people_availability(a.id)='unlinked' else false end,
    'rights',coalesce(g.rights,'{}'),'revision',coalesce(g.revision,0)) order by a.label,a.id),'[]'::jsonb)
   from (
    select distinct u.id,coalesce(nullif(trim(pro.full_name),''),u.email::text) label,
     sales_private.callhippo_role(org,u.id) as level
    from (select i.user_id from sales_private.invitations i where i.organization_id=org
          union select s.user_id from public.sales_access s where s.organization_id=org) ids
    join auth.users u on u.id=ids.user_id left join public.profiles pro on pro.id=u.id
    where u.id<>auth.uid() and u.last_sign_in_at is not null
   ) a left join sales_private.business_grants g on g.org=p.organization_id and g.pipeline=p.id and g.member=a.id
   where a.level='rep' or (owner_mode and a.level='manager')
  )) order by p.name,p.id)
  from public.sales_pipelines p where p.organization_id=org
  and (owner_mode or 'manage'=any(sales_private.business_rights(org,p.id,auth.uid())))
 ),'[]'::jsonb));
end $$;

create function public.sales_save_business_access(org uuid, scope_id uuid, target uuid, permissions text[], expected bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 owner_mode boolean=sales_private.business_admin(org);
 level_name text=sales_private.callhippo_role(org,target);
 normalized text[];
 next_version bigint;
begin
 if auth.uid() is null or target=auth.uid() or auth.jwt()->>'client_id' is not null
 or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or permissions is null or expected is null or cardinality(permissions)>6
 or not exists(select from public.sales_pipelines where id=scope_id and organization_id=org)
 or not (owner_mode or 'manage'=any(sales_private.business_rights(org,scope_id,auth.uid())))
 or coalesce(level_name,'') not in ('manager','rep') or (level_name='manager' and not owner_mode)
 then raise insufficient_privilege; end if;
 normalized=array(select distinct x from unnest(permissions) x order by x);
 if cardinality(normalized)>0 and (
    sales_private.business_role(org,target) is distinct from level_name
    or array_position(normalized,null) is not null
    or (level_name='manager' and normalized<>array['manage'])
    or (level_name='rep' and ('manage'=any(normalized) or not ('discovery'=any(normalized))))
    or (normalized && array['proposal','negotiation','close','handoff'] and not ('pricing'=any(normalized)))
    or ('handoff'=any(normalized) and not ('close'=any(normalized)))
 ) then raise exception 'Check eligibility and required permissions'; end if;
 if expected=0 then
  insert into sales_private.business_grants(org,pipeline,member,rights,changed_by)
   values(org,scope_id,target,normalized,auth.uid()) on conflict do nothing returning revision into next_version;
 else
  update sales_private.business_grants g set rights=normalized,revision=g.revision+1,
   changed_by=auth.uid(),changed_at=clock_timestamp()
  where g.org=$1 and g.pipeline=scope_id and g.member=target and g.revision=expected
  returning revision into next_version;
 end if;
 if next_version is null then raise exception 'Permissions changed. Refresh before saving.';end if;
 return next_version;
end $$;
revoke all on function sales_private.business_role(uuid,uuid), sales_private.business_rights(uuid,uuid,uuid),
 sales_private.business_admin(uuid),sales_private.business_audit(),sales_private.reset_business_rights(),
 public.sales_business_team(uuid),public.sales_save_business_access(uuid,uuid,uuid,text[],bigint)
 from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_business_team(uuid),public.sales_save_business_access(uuid,uuid,uuid,text[],bigint)
 to authenticated,anka_sales_only;

-- The generic record editor must not bypass qualification or closing via raw stage changes.
create policy business_deal_insert on public.sales_records as restrictive for insert to authenticated,anka_sales_only
 with check (kind<>'deal' or public.sales_role(organization_id)='admin');
create policy business_deal_update on public.sales_records as restrictive for update to authenticated,anka_sales_only
 using (kind<>'deal' or public.sales_role(organization_id)='admin')
 with check (kind<>'deal' or public.sales_role(organization_id)='admin');

-- One-time production release only. Run as one transaction after application checks.
set local lock_timeout='5s';
lock table private.staff_release, private.people_links, sales_private.invitations, sales_private.business_grants in share row exclusive mode;
create table private.staff_recovery(
 target uuid primary key, org uuid not null, before_level text not null, before_link jsonb,
 grants_before jsonb not null, release_before jsonb not null,
 owned_count bigint, meetings_count bigint, captured_at timestamptz not null default now()
);
alter table private.staff_recovery enable row level security;
revoke all on private.staff_recovery from public,anon,authenticated,anka_sales_only,anka_design_only,service_role;
do $activate$
declare own uuid; n int;
begin
 if not exists(select from private.staff_release where not enabled and activated_at is null)
  or exists(select from private.staff_cohort) or exists(select from private.staff_requests)
 then raise exception 'Already active or pending setup'; end if;
 select user_id into strict own from public.organization_memberships
 where organization_id=private.people_org() and role='system_owner' and member_kind='team' and status='active';
 insert into private.staff_recovery(target,org,before_level,before_link,grants_before,release_before,owned_count,meetings_count)
 select i.user_id,i.organization_id,i.access_level,to_jsonb(l)-'pending',
 coalesce((select jsonb_agg(to_jsonb(g) order by g.pipeline) from sales_private.business_grants g where g.member=i.user_id and g.org=i.organization_id),'[]'::jsonb),
 (select to_jsonb(r) from private.staff_release r),
 (select count(*) from public.sales_records a where a.organization_id=i.organization_id and a.owner_id=i.user_id),
 (select count(*) from sales_private.sales_meetings a where a.org=i.organization_id and a.closer=i.user_id)
 from sales_private.invitations i left join private.people_links l on l.source='hrm' and l.kind='account' and l.target=i.user_id
 where i.organization_id=private.people_org() and i.access_level='rep';
 get diagnostics n=row_count;
 if n<>4 or exists(select from private.staff_recovery where before_link is not null or grants_before<>'[]'::jsonb)
 then raise exception 'Recheck current access and pairing before release';end if;
 insert into private.staff_cohort(target,expires,address_digest)
 select r.target,now()+interval '15 minutes',sha256(convert_to(r.address,'UTF8')) from private.people_reps() r join private.staff_recovery b on b.target=r.target;
 get diagnostics n=row_count;
 if n<>3 then raise exception 'Recheck eligible cohort';end if;
 update private.staff_release set enabled=true,authorized_by=own,activated_at=now() where singleton;
 if private.staff_enabled() is not true then raise exception 'Owner check failed';end if;
end $activate$;

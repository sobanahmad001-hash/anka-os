create table public.sales_choices(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),
 category text not null check(category in ('tags','industry','source')),
 value text not null check(length(trim(value)) between 1 and 120),retired boolean not null default false,
 unique(organization_id,category,value)
);
alter table public.sales_choices enable row level security;
revoke all on public.sales_choices from public,anon,authenticated;
grant select,insert(organization_id,category,value),update(retired) on public.sales_choices to authenticated;
create policy sales_choices_read on public.sales_choices for select to authenticated using(public.sales_role(organization_id) is not null);
create policy sales_choices_manage on public.sales_choices for all to authenticated using(public.sales_admin(organization_id)) with check(public.sales_admin(organization_id));

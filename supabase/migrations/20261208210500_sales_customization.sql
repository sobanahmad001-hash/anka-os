create table public.sales_fields(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 kind text not null check(kind in ('contact','company','deal')),
 label text not null check(length(trim(label)) between 1 and 120),
 field_type text not null check(field_type in ('text','number','date','checkbox','dropdown')),
 options text[] not null default '{}',
 retired boolean not null default false,
 unique(organization_id,kind,label)
);
create table public.sales_views(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),
 user_id uuid not null default auth.uid(),kind text not null check(kind in ('contact','company','deal')),
 name text not null check(length(trim(name)) between 1 and 120),settings jsonb not null check(jsonb_typeof(settings)='object'),
 unique(organization_id,user_id,kind,name)
);
alter table public.sales_fields enable row level security;
alter table public.sales_views enable row level security;
revoke all on public.sales_fields,public.sales_views from anon,public,authenticated;
grant select,insert(organization_id,kind,label,field_type,options),update(label,options,retired) on public.sales_fields to authenticated;
grant select,insert(organization_id,kind,name,settings),update(name,settings),delete on public.sales_views to authenticated;
create policy sales_fields_read on public.sales_fields for select to authenticated using(public.sales_role(organization_id) is not null);
create policy sales_fields_manage on public.sales_fields for all to authenticated using(public.sales_admin(organization_id)) with check(public.sales_admin(organization_id));
create policy sales_views_own on public.sales_views for all to authenticated using(public.sales_role(organization_id) is not null and user_id=auth.uid()) with check(public.sales_role(organization_id) is not null and user_id=auth.uid());

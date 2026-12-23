-- Private read markers only. Never acknowledge a provider event or change task state.
create table public.sales_inbox_reads (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 event_id uuid not null,
 primary key (organization_id,user_id,event_id)
);
alter table public.sales_inbox_reads enable row level security;
revoke all on public.sales_inbox_reads from public,anon,authenticated,anka_sales_only,service_role;
grant select,insert on public.sales_inbox_reads to authenticated,anka_sales_only;
create policy sales_own_inbox_authenticated on public.sales_inbox_reads
 for all to authenticated
 using (user_id=(select auth.uid()) and ((select auth.jwt())->>'client_id') is null
   and public.sales_role(organization_id) in ('rep','manager','admin'));
create policy sales_own_inbox_anka_sales_only on public.sales_inbox_reads
 for all to anka_sales_only
 using (user_id=(select auth.uid()) and ((select auth.jwt())->>'client_id') is null
   and public.sales_invited_role(organization_id) in ('rep','manager','admin'));
notify pgrst,'reload schema';

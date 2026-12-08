create table public.sales_workshop_references(
 id uuid primary key default gen_random_uuid(),record_id uuid not null references public.sales_records(id),
 client_id uuid references public.agency_clients(id),project_id uuid references public.projects(id),
 check(num_nonnulls(client_id,project_id)=1)
);
create unique index sales_reference_client on public.sales_workshop_references(record_id,client_id) where client_id is not null;
create unique index sales_reference_project on public.sales_workshop_references(record_id,project_id) where project_id is not null;
alter table public.sales_workshop_references enable row level security;
revoke all on public.sales_workshop_references from public,anon,authenticated;
grant select,insert(record_id,client_id,project_id),delete on public.sales_workshop_references to authenticated;
create policy sales_reference_read on public.sales_workshop_references for select to authenticated using(
 exists(select from public.sales_records where id=record_id) and
 (exists(select from public.agency_clients where id=sales_workshop_references.client_id) or exists(select from public.projects where id=sales_workshop_references.project_id)));
create policy sales_reference_add on public.sales_workshop_references for insert to authenticated with check(
 public.sales_can_edit(record_id) and exists(select from public.sales_records r where r.id=record_id and r.kind in ('company','deal') and
 (exists(select from public.agency_clients c where c.id=sales_workshop_references.client_id and c.organization_id=r.organization_id) or
 exists(select from public.projects p where p.id=sales_workshop_references.project_id and p.organization_id=r.organization_id))));
create policy sales_reference_remove on public.sales_workshop_references for delete to authenticated using(public.sales_can_edit(record_id));

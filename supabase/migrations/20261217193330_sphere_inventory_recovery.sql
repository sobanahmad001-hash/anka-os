-- Recovery copies for imported inventory removed during project setup.
-- The original external site and the import audit history are independent.
create table private.sphere_inventory_recovery (
  project_id uuid not null, page_id uuid not null, removed_at timestamptz not null default now(),
  page_record jsonb not null, import_record jsonb not null,
  primary key(project_id,page_id)
);
alter table private.sphere_inventory_recovery enable row level security;
revoke all on private.sphere_inventory_recovery from public,anon,authenticated,anka_design_only,service_role;

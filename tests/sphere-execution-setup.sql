-- Counterparts of production dependency and legacy-link fields for the disposable
-- team-release fixture. This file does not belong in deployed migrations.
create table if not exists public.task_dependencies (
 organization_id uuid, project_id uuid, task_id uuid, depends_on_task_id uuid, dependency_type text
);
create table if not exists public.work_item_dependencies (
 organization_id uuid, work_item_id uuid, depends_on_work_item_id uuid
);
alter table public.work_items add column if not exists parent_work_item_id uuid,
 add column if not exists linked_page_key text, add column if not exists linked_page_path text;

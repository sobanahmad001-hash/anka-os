-- Only the fresh-project test installs the production task guard. Earlier suites
-- seed existing records directly and use small substitutes for org authority.
alter table public.tasks add assigned_by uuid, add row_version bigint default 1;
create table public.departments (organization_id uuid,id text);
insert into public.departments values(md5('org')::uuid,'design'),(md5('org')::uuid,'marketing');
create table public.project_department_participation(
  organization_id uuid,project_id uuid,department_id text,status text
);
create table private.n1c_assignment_history(
  organization_id uuid,project_id uuid,record_kind text,record_id uuid,actor_id uuid,
  previous_assignee_id uuid,assignee_id uuid,row_version bigint not null,delegation_id uuid
);
-- Neither pipeline nor chat actions authorize task edits.
create function private.pipeline_work_version_bump_authorized(jsonb,jsonb) returns boolean language sql as $$select false$$;
create trigger zz_n1c_assignment_guard before insert or update on public.tasks
  for each row execute function private.n1c_guard_assignment();

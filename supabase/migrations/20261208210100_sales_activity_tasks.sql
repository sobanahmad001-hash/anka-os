create table public.sales_activities(
  id uuid primary key,
  record_id uuid not null references public.sales_records(id),
  author_id uuid not null default auth.uid() references auth.users(id),
  kind text not null check(kind in ('Call','Email','Meeting','Note')),
  occurred_at timestamptz not null,
  summary text not null check(length(trim(summary))>0),
  details jsonb not null default '{}'
);
create index sales_activities_timeline on public.sales_activities(record_id,occurred_at desc);
create table public.sales_tasks(
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.sales_records(id),
  activity_id uuid unique references public.sales_activities(id),
  assignee_id uuid not null references auth.users(id),
  title text not null check(length(trim(title))>0),
  due_at timestamptz not null,
  priority text not null default 'Normal' check(priority in ('Low','Normal','High')),
  completed_at timestamptz
);
create index sales_tasks_due on public.sales_tasks(assignee_id,due_at) where completed_at is null;
alter table public.sales_activities enable row level security;
alter table public.sales_tasks enable row level security;
create policy sales_activity_read on public.sales_activities for select to authenticated using(exists(select 1 from public.sales_records r where r.id=record_id));
create policy sales_task_read on public.sales_tasks for select to authenticated using(exists(select 1 from public.sales_records r where r.id=record_id));
revoke all on public.sales_activities,public.sales_tasks from public,anon,authenticated;
grant select on public.sales_activities,public.sales_tasks to authenticated;

create function public.sales_log_entry(entry_id uuid, target uuid, entry_kind text, happened timestamptz, body text, metadata jsonb, next_title text, next_due timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare rec public.sales_records; previous public.sales_activities;
begin
  select * into strict rec from public.sales_records where id=target for share;
  if not coalesce(public.sales_admin(rec.organization_id) or (public.sales_role(rec.organization_id)='rep' and rec.owner_id=auth.uid()),false) then raise exception 'Sales write access required'; end if;
  if (nullif(trim(next_title),'') is null) <> (next_due is null) then raise exception 'Provide both task title and due date'; end if;
  insert into public.sales_activities(id,record_id,kind,occurred_at,summary,details)
  values(entry_id,target,entry_kind,happened,body,metadata) on conflict(id) do nothing;
  if not found then
    select * into strict previous from public.sales_activities where id=entry_id;
    if previous.author_id<>auth.uid() or previous.record_id<>target or previous.summary<>body or previous.kind<>entry_kind or previous.occurred_at<>happened or previous.details<>metadata then raise exception 'Activity identifier already used'; end if;
    if exists(select 1 from public.sales_tasks where activity_id=entry_id and (title is distinct from next_title or due_at is distinct from next_due)) or ((next_due is not null) <> exists(select 1 from public.sales_tasks where activity_id=entry_id)) then raise exception 'Task differs from saved entry'; end if;
    return entry_id;
  end if;
  if next_due is not null then
    insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at) values(target,entry_id,auth.uid(),next_title,next_due);
  end if;
  return entry_id;
end $$;
revoke all on function public.sales_log_entry(uuid,uuid,text,timestamptz,text,jsonb,text,timestamptz) from public,anon;
grant execute on function public.sales_log_entry(uuid,uuid,text,timestamptz,text,jsonb,text,timestamptz) to authenticated;

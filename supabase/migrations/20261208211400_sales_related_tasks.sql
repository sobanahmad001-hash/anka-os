create table public.sales_task_links(
 task_id uuid not null references public.sales_tasks(id),record_id uuid not null references public.sales_records(id),
 primary key(task_id,record_id)
);
alter table public.sales_task_links enable row level security;
revoke all on public.sales_task_links from public,anon,authenticated;
grant select on public.sales_task_links to authenticated;
create policy sales_task_link_read on public.sales_task_links for select to authenticated using(exists(select from public.sales_tasks where id=task_id) and exists(select from public.sales_records where id=record_id));
create function public.sales_set_task_links(task uuid,related uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare primary_record public.sales_records;possible public.sales_records;rec uuid;current_task public.sales_tasks;
begin
 select * into strict current_task from public.sales_tasks where id=task for update;
 select * into strict primary_record from public.sales_records where id=current_task.record_id;
 if not coalesce(public.sales_admin(primary_record.organization_id) or (public.sales_role(primary_record.organization_id)='rep' and primary_record.owner_id=auth.uid()),false) then raise exception 'Record owner or administrator required';end if;
 delete from public.sales_task_links where task_id=task;
 foreach rec in array coalesce(related,'{}'::uuid[]) loop
 select * into strict possible from public.sales_records where id=rec and organization_id=primary_record.organization_id;
 if not (public.sales_admin(primary_record.organization_id) or possible.owner_id=auth.uid() or possible.visibility='team') then raise exception 'Related record unavailable';end if;
 if rec<>primary_record.id then insert into public.sales_task_links values(task,rec) on conflict do nothing;end if;
 end loop;
end $$;
revoke all on function public.sales_set_task_links(uuid,uuid[]) from public,anon;
grant execute on function public.sales_set_task_links(uuid,uuid[]) to authenticated;
create function public.sales_record_tasks(target uuid) returns setof public.sales_tasks language sql stable security invoker set search_path='' as $$
 select t.* from public.sales_tasks t where t.record_id=target or exists(select from public.sales_task_links l where l.task_id=t.id and l.record_id=target)
$$;
revoke all on function public.sales_record_tasks(uuid) from public,anon;
grant execute on function public.sales_record_tasks(uuid) to authenticated;

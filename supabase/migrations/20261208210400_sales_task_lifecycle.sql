grant insert(record_id,title,assignee_id,due_at,priority),update(title,assignee_id,due_at,priority,completed_at) on public.sales_tasks to authenticated;
create policy sales_task_add on public.sales_tasks for insert to authenticated with check(public.sales_can_edit(record_id));
create policy sales_task_edit on public.sales_tasks for update to authenticated using(
 public.sales_can_edit(record_id) or (assignee_id=auth.uid() and exists(select from public.sales_records r where r.id=record_id and public.sales_role(r.organization_id)='rep'))
) with check(exists(select from public.sales_records where id=record_id));
create function public.sales_validate_assignee() returns trigger language plpgsql security definer set search_path='' as $$
declare rec public.sales_records;
begin
 select * into strict rec from public.sales_records where id=new.record_id;
 if not exists(select from public.organization_memberships m left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=rec.organization_id and m.user_id=new.assignee_id and m.status='active' and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin') or (a.access_level='rep' and (rec.visibility='team' or rec.owner_id=m.user_id)))) then
 raise exception 'Choose a Sales assignee with access to this record';end if;
 return new;
end $$;
revoke all on function public.sales_validate_assignee() from public;
create trigger sales_validate_assignee before insert or update of assignee_id on public.sales_tasks for each row execute function public.sales_validate_assignee();
create function public.sales_track_task() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.sales_record_history(record_id,changes) values(new.record_id,jsonb_build_object('task',jsonb_build_object('from',case when tg_op='UPDATE' then to_jsonb(old) end,'to',to_jsonb(new))));
 return new;
end $$;
revoke all on function public.sales_track_task() from public;
create trigger sales_task_history after insert or update on public.sales_tasks for each row execute function public.sales_track_task();
create function public.sales_assignees(target uuid) returns table(user_id uuid) language sql stable security definer set search_path='' as $$
 select m.user_id from public.sales_records r join public.organization_memberships m on m.organization_id=r.organization_id left join public.sales_access a on a.organization_id=r.organization_id and a.user_id=m.user_id
 where r.id=target and public.sales_role(r.organization_id) is not null and (public.sales_admin(r.organization_id) or r.owner_id=auth.uid() or r.visibility='team') and m.status='active' and m.member_kind='team' and (m.role in ('system_owner','operations_admin') or (a.access_level='rep' and (r.visibility='team' or r.owner_id=m.user_id)))
$$;
revoke all on function public.sales_assignees(uuid) from public;
grant execute on function public.sales_assignees(uuid) to authenticated;

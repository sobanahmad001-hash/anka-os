create function public.sales_task_reminder() returns trigger language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
 if tg_op='UPDATE' and (old.assignee_id,old.due_at,old.completed_at) is not distinct from (new.assignee_id,new.due_at,new.completed_at) then return new;end if;
 select organization_id into strict org from public.sales_records where id=new.record_id;
 update public.notifications set archived_at=now() where organization_id=org and entity_type='sales_task' and entity_id=new.id and archived_at is null;
 if new.completed_at is null then
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 values(org,new.assignee_id,'task_assigned','Sales follow-up','Due '||to_char(new.due_at at time zone 'UTC','YYYY-MM-DD HH24:MI')||' UTC','sales_task',new.id,'/sphere/sales?record='||new.record_id::text);
 end if;
 return new;
end $$;
revoke all on function public.sales_task_reminder() from public,anon,authenticated;
create trigger sales_task_reminder after insert or update of assignee_id,due_at,completed_at on public.sales_tasks for each row execute function public.sales_task_reminder();

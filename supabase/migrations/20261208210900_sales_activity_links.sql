create table public.sales_activity_links(
 activity_id uuid not null references public.sales_activities(id),record_id uuid not null references public.sales_records(id),
 primary key(activity_id,record_id)
);
alter table public.sales_activity_links enable row level security;
revoke all on public.sales_activity_links from public,anon,authenticated;
grant select,insert,delete on public.sales_activity_links to authenticated;
create policy sales_activity_link_read on public.sales_activity_links for select to authenticated using(exists(select from public.sales_activities where id=activity_id) and exists(select from public.sales_records where id=record_id));
create policy sales_activity_link_add on public.sales_activity_links for insert to authenticated with check(exists(
 select from public.sales_activities a join public.sales_records source on source.id=a.record_id join public.sales_records target on target.organization_id=source.organization_id
 where a.id=activity_id and target.id=sales_activity_links.record_id and target.id<>source.id and public.sales_can_edit(source.id)
));
create policy sales_activity_link_remove on public.sales_activity_links for delete to authenticated using(exists(select from public.sales_activities a where a.id=activity_id and public.sales_can_edit(a.record_id)));
create function public.sales_record_timeline(target uuid) returns setof public.sales_activities language sql stable security invoker set search_path='' as $$
 select a.* from public.sales_activities a where a.record_id=target or exists(select from public.sales_activity_links l where l.activity_id=a.id and l.record_id=target) order by a.occurred_at desc,a.id
$$;
create function public.sales_log_linked_entry(entry_id uuid,target uuid,entry_kind text,happened timestamptz,body text,metadata jsonb,next_title text,next_due timestamptz,related uuid[]) returns uuid language plpgsql security invoker set search_path='' as $$
declare saved uuid;
begin
 saved=public.sales_log_entry(entry_id,target,entry_kind,happened,body,metadata,next_title,next_due);
 insert into public.sales_activity_links(activity_id,record_id) select distinct saved,item from unnest(related) item where item<>target on conflict do nothing;
 return saved;
end $$;
revoke all on function public.sales_record_timeline(uuid),public.sales_log_linked_entry(uuid,uuid,text,timestamptz,text,jsonb,text,timestamptz,uuid[]) from public,anon;
grant execute on function public.sales_record_timeline(uuid),public.sales_log_linked_entry(uuid,uuid,text,timestamptz,text,jsonb,text,timestamptz,uuid[]) to authenticated;

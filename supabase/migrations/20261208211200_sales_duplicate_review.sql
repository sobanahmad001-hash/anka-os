create table public.sales_merges(
 source_id uuid primary key references public.sales_records(id),
 kept_id uuid not null references public.sales_records(id),
 merged_at timestamptz not null default clock_timestamp(),merged_by uuid not null default auth.uid(),check(source_id<>kept_id)
);
alter table public.sales_merges enable row level security;
revoke all on public.sales_merges from public,anon,authenticated;
grant select on public.sales_merges to authenticated;
create policy sales_merge_read on public.sales_merges for select to authenticated using(exists(select from public.sales_records where id=source_id) and exists(select from public.sales_records where id=kept_id));
create function public.sales_merge_duplicates(kept uuid,source uuid) returns void language plpgsql security definer set search_path='' as $$
declare target public.sales_records;duplicate public.sales_records;old_company uuid;new_company uuid;rel public.sales_relations;
begin
 if kept=source then raise exception 'Choose two distinct records';end if;
 perform 1 from public.sales_records where id in (kept,source) order by id for update;
 select * into strict target from public.sales_records where id=kept;
 select * into strict duplicate from public.sales_records where id=source;
 if not public.sales_admin(target.organization_id) or target.organization_id<>duplicate.organization_id then raise exception 'Same-organization administrator required';end if;
 if exists(select from public.sales_merges where source_id=source and kept_id=kept) then return;end if;
 if target.kind not in ('company','contact') or target.kind<>duplicate.kind or target.archived or duplicate.archived or target.visibility<>duplicate.visibility or target.owner_id<>duplicate.owner_id then raise exception 'Select active records of the same type, owner and visibility';end if;
 if exists(select from public.sales_merges where source_id in (kept,source) or kept_id=source) then raise exception 'Review the existing merge first';end if;
 select related_id into old_company from public.sales_relations where record_id=source and relation='company';
 select related_id into new_company from public.sales_relations where record_id=kept and relation='company';
 if old_company is not null and new_company is not null and old_company<>new_company then raise exception 'Resolve different company links before merging';end if;
 for rel in select * from public.sales_relations where record_id=source or related_id=source loop
 delete from public.sales_relations where record_id=rel.record_id and related_id=rel.related_id;
 insert into public.sales_relations values(case when rel.record_id=source then kept else rel.record_id end,case when rel.related_id=source then kept else rel.related_id end,rel.relation) on conflict do nothing;
 end loop;
 insert into public.sales_merges(source_id,kept_id) values(source,kept);
 update public.sales_records set details=duplicate.details||target.details where id=kept;
 update public.sales_records set archived=true where id=source;
 update public.sales_tasks set record_id=kept where record_id=source;
 insert into public.sales_activity_links(activity_id,record_id) select a.id,kept from public.sales_activities a where a.record_id=source on conflict do nothing;
 insert into public.sales_activity_links(activity_id,record_id) select activity_id,kept from public.sales_activity_links where record_id=source on conflict do nothing;
 insert into public.sales_record_history(record_id,changes) values(kept,jsonb_build_object('combined_record',source));
end $$;
revoke all on function public.sales_merge_duplicates(uuid,uuid) from public,anon;
grant execute on function public.sales_merge_duplicates(uuid,uuid) to authenticated;

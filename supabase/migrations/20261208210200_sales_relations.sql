-- Set explicit privileges even when the installation grants new tables to API roles by default.
revoke all on public.sales_records,public.sales_access,public.sales_tasks,public.sales_activities from anon,authenticated,public;
grant select on public.sales_records,public.sales_tasks,public.sales_activities to authenticated;
grant select,insert,update,delete on public.sales_access to authenticated;
grant insert(organization_id,kind,name,owner_id,visibility,details), update(name,owner_id,visibility,details,archived) on public.sales_records to authenticated;

create table public.sales_relations(
  record_id uuid not null references public.sales_records(id),
  related_id uuid not null references public.sales_records(id),
  relation text not null check(relation in ('company','contact')),
  primary key(record_id,related_id)
);
create unique index sales_one_company on public.sales_relations(record_id) where relation='company';
create index sales_related_records on public.sales_relations(related_id);
alter table public.sales_relations enable row level security;
revoke all on public.sales_relations from public,anon,authenticated;
grant select,insert,delete on public.sales_relations to authenticated;

create function public.sales_can_edit(target uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.sales_records r where id=target and (public.sales_admin(r.organization_id) or (public.sales_role(r.organization_id)='rep' and r.owner_id=auth.uid())))
$$;
create policy sales_relation_read on public.sales_relations for select to authenticated using(
 exists(select 1 from public.sales_records where id=record_id) and exists(select 1 from public.sales_records where id=related_id)
);
create policy sales_relation_add on public.sales_relations for insert to authenticated with check(
 public.sales_can_edit(record_id) and exists(
 select 1 from public.sales_records source join public.sales_records dest on source.organization_id=dest.organization_id
 where source.id=record_id and dest.id=related_id and dest.kind=relation
 and ((relation='company' and source.kind in ('contact','deal')) or (relation='contact' and source.kind='deal')))
);
create policy sales_relation_remove on public.sales_relations for delete to authenticated using(
 public.sales_can_edit(record_id) and exists(select 1 from public.sales_records where id=related_id)
);
create table public.sales_record_history(
 id bigint generated always as identity primary key,
 record_id uuid not null references public.sales_records(id),
 changed_at timestamptz not null default clock_timestamp(),
 changed_by uuid default auth.uid(),
 changes jsonb not null
);
create index sales_history_record on public.sales_record_history(record_id,changed_at desc);
alter table public.sales_record_history enable row level security;
revoke all on public.sales_record_history from public,anon,authenticated;
grant select on public.sales_record_history to authenticated;
create policy sales_history_read on public.sales_record_history for select to authenticated using(exists(select 1 from public.sales_records where id=record_id));
create function public.sales_track_record() returns trigger language plpgsql security definer set search_path='' as $$
declare changes jsonb;
begin
 if tg_op='INSERT' then changes=jsonb_build_object('created',true);
 else
 select jsonb_object_agg(k,jsonb_build_object('from',to_jsonb(old)->k,'to',to_jsonb(new)->k)) into changes
 from jsonb_object_keys(to_jsonb(new)-'updated_at') k where to_jsonb(old)->k is distinct from to_jsonb(new)->k;
 end if;
 if changes is not null then insert into public.sales_record_history(record_id,changes) values(new.id,changes); end if;
 return new;
end $$;
revoke all on function public.sales_track_record() from public;
create trigger sales_record_history after insert or update on public.sales_records for each row execute function public.sales_track_record();

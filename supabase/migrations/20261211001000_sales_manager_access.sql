alter table public.sales_access drop constraint sales_access_access_level_check;
alter table public.sales_access add constraint sales_access_access_level_check check(access_level in ('rep','reader','manager'));

alter policy sales_read on public.sales_records using (
 public.sales_role(organization_id) in ('admin','manager')
 or (public.sales_role(organization_id)='rep' and owner_id=auth.uid())
 or (public.sales_role(organization_id)='reader' and (owner_id=auth.uid() or visibility='team'))
);

alter policy sales_recording_assigned on public.sales_call_recordings using (
 exists(select 1 from public.sales_activities a join public.sales_records r on r.id=a.record_id
 where a.id=activity_id and (public.sales_can_edit(r.id) or public.sales_role(r.organization_id)='manager'))
);

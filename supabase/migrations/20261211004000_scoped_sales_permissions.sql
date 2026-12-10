create function public.sales_invited_role(org uuid) returns text
language sql stable security definer set search_path='' as $$
 select access_level from sales_private.invitations where organization_id=org and user_id=auth.uid()
$$;
revoke all on function public.sales_invited_role(uuid) from public,anon;
grant execute on function public.sales_invited_role(uuid) to authenticated,anka_sales_only;
CREATE OR REPLACE FUNCTION public.sales_role(org uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case when public.sales_invited_role(org) is not null then public.sales_invited_role(org) when public.sales_admin(org) then 'admin' when public.is_team_organization_member(org) then
    (select access_level from public.sales_access where organization_id=org and user_id=auth.uid()) end
$function$
;
CREATE OR REPLACE FUNCTION public.sales_check_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from public.organization_memberships where organization_id=new.organization_id and user_id=new.owner_id and status='active' and member_kind='team') and not exists(select from sales_private.invitations where organization_id=new.organization_id and user_id=new.owner_id and access_level='rep') then
    raise exception 'Choose an active team member';
  end if;
  new.updated_at=clock_timestamp();
  return new;
end $function$
;
grant execute on function public.sales_role(uuid) to anka_sales_only;
grant select on public.sales_records,public.sales_activities,public.sales_tasks,public.sales_call_recordings to anka_sales_only;
grant insert(organization_id,kind,name,details) on public.sales_records to anka_sales_only;
grant update(name,details) on public.sales_records to anka_sales_only;
create policy scoped_sales_records_read on public.sales_records for select to anka_sales_only using (
 public.sales_invited_role(organization_id)='manager' or
 (public.sales_invited_role(organization_id)='rep' and owner_id=auth.uid())
);
create policy scoped_sales_contacts_create on public.sales_records for insert to anka_sales_only with check (
 kind='contact' and owner_id=auth.uid() and public.sales_invited_role(organization_id)='rep'
);
create policy scoped_sales_contacts_edit on public.sales_records for update to anka_sales_only using (
 kind='contact' and owner_id=auth.uid() and public.sales_invited_role(organization_id)='rep'
) with check(kind='contact' and owner_id=auth.uid() and public.sales_invited_role(organization_id)='rep');
create policy scoped_sales_activity_read on public.sales_activities for select to anka_sales_only using (
 exists(select from public.sales_records r where r.id=record_id)
);
create policy scoped_sales_tasks_read on public.sales_tasks for select to anka_sales_only using (
 exists(select from public.sales_records r where r.id=record_id)
);
create policy scoped_sales_recordings_read on public.sales_call_recordings for select to anka_sales_only using (
 exists(select from public.sales_activities a where a.id=activity_id)
);

grant execute on function public.sales_log_entry(uuid,uuid,text,timestamptz,text,jsonb,text,timestamptz) to anka_sales_only;

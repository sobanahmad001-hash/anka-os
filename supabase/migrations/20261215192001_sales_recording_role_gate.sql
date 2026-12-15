-- The restricted Sales role has no USAGE on auth. Resolve the role inside the gate.
create function public.sales_can_play_recording(activity uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.sales_activities a join public.sales_records r on r.id=a.record_id
 where a.id=activity and public.sales_role(r.organization_id) in ('manager','admin'))
$$;
revoke all on function public.sales_can_play_recording(uuid) from public,anon;
grant execute on function public.sales_can_play_recording(uuid) to authenticated,anka_sales_only;
alter policy sales_recordings_manager_boundary on public.sales_call_recordings using (public.sales_can_play_recording(activity_id));
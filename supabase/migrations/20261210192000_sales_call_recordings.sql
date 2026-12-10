create table public.sales_call_recordings (
 activity_id uuid primary key references public.sales_activities(id),
 media_url text not null
);
alter table public.sales_call_recordings enable row level security;
revoke all on public.sales_call_recordings from public,anon,authenticated;
grant select on public.sales_call_recordings to authenticated;
create policy sales_recording_assigned on public.sales_call_recordings for select to authenticated using(
 exists(select from public.sales_activities a where a.id=activity_id and public.sales_can_edit(a.record_id))
);
alter function public.sales_receive_callhippo(text,jsonb) rename to sales_receive_callhippo_activity;
revoke execute on function public.sales_receive_callhippo_activity(text,jsonb) from service_role;
create function public.sales_receive_callhippo(token_digest text,event jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare allowed boolean; activity uuid; media text=event->>'recordingUrl';
begin
 allowed=public.sales_receive_callhippo_activity(token_digest,event);
 if allowed and lower(coalesce(event->>'activityType',event->>'type',''))='call' and media is not null and length(media)<=8192
 and media ~* '^https://(callhippo-media\.s3([.-][a-z0-9-]+)?\.amazonaws\.com|([a-z0-9-]+\.)*callhippo\.com)/[^[:space:]]+$' then
   select r.activity_id into activity from public.sales_callhippo_receipts r join public.sales_callhippo_connections c using(organization_id)
   where c.token_hash=token_digest and r.call_sid=event->>'callSid' and r.activity_id is not null;
   if activity is not null then
     insert into public.sales_call_recordings(activity_id,media_url) values(activity,media)
     on conflict(activity_id) do update set media_url=excluded.media_url;
   end if;
 end if;
 return allowed;
end $$;
revoke all on function public.sales_receive_callhippo(text,jsonb) from public,anon,authenticated;
grant execute on function public.sales_receive_callhippo(text,jsonb) to service_role;
alter table public.sales_research_runs drop constraint sales_research_runs_mode_check;
alter table public.sales_research_runs add constraint sales_research_runs_mode_check check(mode in ('research','question','call_analysis'));
alter table public.sales_call_recordings add column analysis jsonb;
grant select,update(analysis) on public.sales_call_recordings to service_role;

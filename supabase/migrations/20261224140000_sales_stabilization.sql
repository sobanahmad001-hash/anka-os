-- Transactional and additive. Keep existing OIDs and grants. No customer rows are rewritten.
set local lock_timeout = '1500ms';

-- The board and save checks call these once or more per contact. SQL functions
-- with a fixed search_path cannot inline. PL/pgSQL caches the statements while
-- retaining volatility, security context, and the original decision rules.
CREATE OR REPLACE FUNCTION sales_private.business_outcome(d jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 return (
 select coalesce(nullif(trim(d->>'rep_outcome'),''),nullif(trim(d->>'outcome'),''))
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.call_number(raw text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
begin
 return (
 with n as (select regexp_replace(trim(raw),'[ ().-]','','g') as v)
 select case when v ~ '^[2-9][0-9]{9}$' then '+1'||v
             when v ~ '^1[2-9][0-9]{9}$' then '+'||v
             when v ~ '^[+][1-9][0-9]{6,14}$' then v
             when v ~ '^00[1-9][0-9]{6,14}$' then '+'||substr(v,3) end from n
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.intel_key(d jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 return (
 select md5(jsonb_build_array(lower(trim(coalesce(nullif(d->>'company_name',''),d->>'company'))),
 sales_private.call_number(coalesce(nullif(d->>'main_phone',''),d->>'phone')),
 lower(trim(coalesce(nullif(d->>'company_website',''),d->>'website'))),lower(trim(d->>'city')))::text)
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.sales_category(outcome text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 return (
 select case outcome when 'Callback requested' then 'promise' when 'Interested' then 'interested'
 when 'Appointment booked' then 'appointment' when 'Not interested' then 'declined'
 when 'No answer' then 'retry' when 'Left voicemail' then 'retry' when 'Nurture' then 'nurture' else 'task' end
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.sales_declined(c uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return (
 select coalesce((select lower(sales_private.business_outcome(a.details)) in ('declined','not interested')
 from (
 select x.id,x.details,x.occurred_at from public.sales_activities x where x.record_id=c
 union all select x.id,x.details,x.occurred_at from public.sales_activity_links l join public.sales_activities x on x.id=l.activity_id where l.record_id=c and x.record_id<>c
 ) a where lower(sales_private.business_outcome(a.details)) in ('declined','not interested','reopened')
 order by greatest(a.occurred_at,(select max(x.created_at) from sales_private.callhippo_outcomes x where x.activity_id=a.id)) desc,a.id desc limit 1),false)
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.sales_keys(d jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 return (
 select array(
   select distinct v from (
     select 'p:'||coalesce(sales_private.call_number(x),nullif(regexp_replace(x,'[^0-9]','','g'),'')) v
     from unnest(array[d->>'phone',d->>'main_phone',d->>'direct_phone']) x
     where length(regexp_replace(x,'[^0-9]','','g'))>=7
     union all
     select 'e:'||nullif(lower(trim(x)),'') from unnest(array[d->>'email',d->>'public_email',d->>'verified_email']) x
   ) contacts where v is not null order by v
 )
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.sales_stopped(o uuid, c uuid, d jsonb, ch text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return (
 select sales_private.prospect_blocked(case when ch='phone' then d-'unsubscribed' else d-'do_not_call'-'dnc' end)
 or (ch='email' and lower(coalesce(d->>'do_not_email','')) in ('true','yes','1'))
 or exists(select from sales_private.sales_stops s where s.org=o and s.channel in ('all',ch)
 and (s.contact=c or s.keys && sales_private.sales_keys(d)))
 );
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.waiting_reply(contact uuid)
 RETURNS TABLE(at timestamp with time zone, channel text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return query
 with recent as (
  select distinct on (coalesce(a.details->>'manual_channel',a.kind))
   a.occurred_at,coalesce(a.details->>'manual_channel',a.kind) source,a.details->>'direction' direction
  from public.sales_activities a where a.record_id=$1 and
   ((a.kind='Email' and (a.details->>'direction'='in' or exists(
     select from sales_private.agent_mail m where m.id=a.id and m.contact_id=$1 and m.direction='out' and m.state='accepted')))
    or (a.kind='Note' and a.details->>'manual_channel' in ('LinkedIn','WhatsApp')))
  order by coalesce(a.details->>'manual_channel',a.kind),a.occurred_at desc,a.id desc
 )
 select occurred_at,source from recent where direction in ('incoming','in') order by occurred_at,source limit 1;
end
$function$;

CREATE OR REPLACE FUNCTION sales_private.prospect_blocked(d jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
 if jsonb_typeof(d) <> 'object' then raise exception 'cannot call jsonb_each_text on a non-object' using errcode='22023'; end if;
 if not (d ?| array['suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked']) then return false; end if;
 return (
 select exists(
   select from unnest(array['suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked']) k
   where lower(trim(d->>k)) not in ('','no','false','0','none')
 )
 );
end
$function$;


-- Preserve the provider-independent authorization decision and the old
-- signature for outstanding receipt reconciliation. Move callers by exact
-- function name, keeping their owner, privileges, signature and body intact.
do $move$
declare item record;
begin
 if to_regprocedure('sales_private.operator_role(uuid,uuid)') is not null then
   raise exception 'Operator helper already exists. Check migration history.';
 end if;
 alter function sales_private.callhippo_role(uuid,uuid) rename to operator_role;
 for item in
   select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('public','sales_private') and p.prokind='f'
   and p.proname in ('sales_business_team','sales_calendar_bridge','sales_call_capture','sales_call_reviews','sales_campaign_inbox','sales_conversation_desk','sales_inbound_desk','sales_inbound_service','sales_mail_transport','sales_review_followup','sales_save_business_access','sales_save_call_outcome','sales_work_board','business_role','calendar_event_change','incoming_offer','quick_access','sales_meeting_alert','sales_tick','sales_work_action','voice_allowed')
   and p.proowner=current_user::regrole and strpos(p.prosrc,'sales_private.callhippo_role(')>0
 loop
   execute replace(pg_get_functiondef(item.oid),'sales_private.callhippo_role(','sales_private.operator_role(');
 end loop;
end $move$;

revoke all on function sales_private.operator_role(uuid,uuid) from public,anon,authenticated,anka_sales_only,service_role;

create function sales_private.callhippo_role(org uuid,actor uuid) returns text
language sql stable security definer set search_path='' as $$
 select sales_private.operator_role($1,$2)
$$;
revoke all on function sales_private.callhippo_role(uuid,uuid) from public, anon, authenticated, anka_sales_only, service_role;

-- Match the duplicate-call guard and the active sales queue, including the
-- existing archived-contact and organization boundaries. No index drops.
create index if not exists sales_provider_call_window on public.sales_activities(record_id,author_id,occurred_at desc)
 where kind='Call' and details->>'source' in ('CallHippo','Telnyx');
create index if not exists sales_active_owner_queue on public.sales_records(organization_id,owner_id,id)
 where kind='contact' and not archived;
create index if not exists sales_live_reminder_entity on public.notifications(entity_type,entity_id,user_id)
 where archived_at is null and entity_type in ('sales_due','sales_late','sales_meeting');
create index if not exists sales_unmatched_receipts_by_time on public.sales_callhippo_receipts(organization_id,received_at desc)
 where activity_id is null;

-- Never scan the entire pool or lock unchanged research rows just to start
-- an empty batch. Preserve pending work and periodic discovery of free rows
-- even when the paid window has ended. Paid verification remains server-side.
do $guard$
declare r record; definition text;
begin
 for r in select * from (values
 ('sales_private.dispatch_intel()', $q$if not exists(select from sales_private.intel_batch where enabled) then return;end if;$q$,
 $q$if not exists(select from sales_private.intel_batch where enabled and ends>now())
      and not exists(select from sales_private.intel where state in ('queued','running','sent'))
      and extract(minute from now())::int % 10 <> 0 then return;end if;
 if not exists(select from sales_private.intel_batch where enabled) then return;end if;$q$),
 ('sales_private.intel_queue()', $q$on conflict(subject) do update set fingerprint=excluded.fingerprint$q$,
 $q$and not exists(select from sales_private.intel old where old.subject=r.id and old.org=r.organization_id
    and old.fingerprint=sales_private.intel_key(r.details))
 on conflict(subject) do update set fingerprint=excluded.fingerprint$q$),
 ('sales_private.dispatch_leads()', $q$if not pg_try_advisory_xact_lock(hashtextextended('sales-dispatch-leads',0))$q$,
 $q$if not exists(select from sales_private.acquisition_policies where enabled and generation_enabled)
    and not exists(select from sales_private.lead_searches where criteria->>'mode'='auto' and phase in ('reserved','running','staged')) then return;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('sales-dispatch-leads',0))$q$),
 ('private.sphere_prepare_tick(text)', $q$if not pg_try_advisory_xact_lock(910114,905)$q$,
 $q$if not exists(select from private.sphere_prep_policy where stopped is null)
    and not exists(select from private.sphere_prep_jobs) then return 0;end if;
 if not pg_try_advisory_xact_lock(910114,905)$q$),
 ('private.wake_website_tracking()', $q$select * into config from private.website_tracking_scheduler where enabled;$q$,
 $q$if not exists(select from private.website_tracking_links l
   join private.gsc_property_bindings b on b.id=l.direct_binding and b.project_id=l.project_id
     and b.organization_id=l.organization_id and b.revision=l.direct_revision
   where l.enabled and l.policy_id is not null)
   and not exists(select from private.website_observation_schedules where enabled)
   and not exists(select from private.website_observation_queue where next_check<=now())
 then return null;end if;
 select * into config from private.website_tracking_scheduler where enabled;$q$)
 ) changes(signature,needle,replacement)
 loop
   definition:=pg_get_functiondef(r.signature::regprocedure);
   if array_length(string_to_array(definition,r.needle),1) is distinct from 2 then
     raise exception 'Review scheduler change for %',r.signature;
   end if;
   execute replace(definition,r.needle,r.replacement);
 end loop;
end $guard$;
-- Keep one implementation of each board. Pass an explicit history
-- argument through both paths. The old entry points preserve their OIDs,
-- grants, organization checks and full result, including historical calls.
do $history$
declare definition text=pg_get_functiondef('public.sales_work_board(uuid,uuid)'::regprocedure);
        focus_def text=pg_get_functiondef('public.sales_focus_board(uuid)'::regprocedure);
        field text; marker text;
begin
 if to_regprocedure('sales_private.sales_work_board(uuid,uuid,boolean)') is not null or
    to_regprocedure('sales_private.sales_focus_board(uuid,boolean)') is not null then
   raise exception 'Board implementation already exists';
 end if;
 marker:='CREATE OR REPLACE FUNCTION public.sales_work_board(org uuid, target uuid DEFAULT NULL::uuid)';
 if not starts_with(definition,marker) then raise exception 'Review board signature';end if;
 definition:=replace(definition,marker,'CREATE FUNCTION sales_private.sales_work_board(org uuid, target uuid, include_receipts boolean)');
 foreach field in array array['calls','exceptions'] loop
   marker:=quote_literal(field)||',case when manager then';
   if array_length(string_to_array(definition,marker),1) is distinct from 2 then
     raise exception 'Review board history field %',field;
   end if;
   definition:=replace(definition,marker,quote_literal(field)||',case when manager and $3 then');
 end loop;
 execute definition;
 marker:='CREATE OR REPLACE FUNCTION public.sales_focus_board(org uuid)';
 if not starts_with(focus_def,marker) or
    array_length(string_to_array(focus_def,'public.sales_work_board(org)'),1) is distinct from 2 then
   raise exception 'Review focus signature';
 end if;
 focus_def:=replace(focus_def,marker,'CREATE FUNCTION sales_private.sales_focus_board(org uuid, include_receipts boolean)');
 execute replace(focus_def,'public.sales_work_board(org)','sales_private.sales_work_board(org,null,$2)');
end $history$;

revoke all on function sales_private.sales_work_board(uuid,uuid,boolean),sales_private.sales_focus_board(uuid,boolean)
 from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_work_board(org uuid,target uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
 select sales_private.sales_work_board($1,$2,true)
$$;

create or replace function public.sales_focus_board(org uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select sales_private.sales_focus_board($1,true)
$$;

create function public.sales_daily_board(org uuid,focus boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select (case when $2 then sales_private.sales_focus_board($1,false) else sales_private.sales_work_board($1,null,false) end)
        || '{"history_deferred":true}'::jsonb
$$;
revoke all on function public.sales_daily_board(uuid,boolean) from public,anon,authenticated,anka_sales_only,service_role;
grant execute on function public.sales_daily_board(uuid,boolean) to authenticated,anka_sales_only;
notify pgrst,'reload schema';

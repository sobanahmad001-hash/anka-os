-- Correlate a shared embedded seat only when the provider returns the exact 
-- single-use reference and the same contact, number and agent are eligible.
create table sales_private.dial_tickets (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,
 actor_id uuid not null,contact_id uuid not null,destination text not null,
 created_at timestamptz not null default now(),provider_sid text,unique(organization_id,provider_sid));
alter table sales_private.dial_tickets enable row level security;
revoke all on sales_private.dial_tickets from public,anon,authenticated,anka_sales_only;
create index dial_ticket_age on sales_private.dial_tickets(created_at);
create function public.sales_start_embedded(target uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid; n text; ref uuid;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only') then raise insufficient_privilege;end if;
 n=public.sales_checked_phone(target);
 select organization_id into strict o from public.sales_records where id=target and not archived and kind='contact' and sales_private.call_number(details->>'phone')=n;
 insert into sales_private.dial_tickets(organization_id,actor_id,contact_id,destination) values(o,auth.uid(),target,n) returning id into ref;
 delete from sales_private.dial_tickets where created_at<now()-interval '30 days' and organization_id=o;
 return jsonb_build_object('phone',n,'reference',ref);
end $$;
revoke all on function public.sales_start_embedded(uuid) from public,anon;
grant execute on function public.sales_start_embedded(uuid) to authenticated,anka_sales_only;

CREATE OR REPLACE FUNCTION public.sales_receive_callhippo_activity(token_digest text, event jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare embedded sales_private.dial_tickets; ref text; elapsed text; org uuid; actor uuid; role_name text; contacts uuid[]; contact uuid; activity uuid; sid text=event->>'callSid';
 direction text=lower(event->>'callType'); status text=lower(event->>'status'); number text; happened timestamptz; seconds integer;
 receipt public.sales_callhippo_receipts; attempt sales_private.callhippo_attempts; matched_attempt boolean; mapped uuid[]; reason text;
 address text=lower(trim(event->>'email')); provider_agent text=event#>>'{extraParams,agentId}';
begin
 select c.organization_id into org from public.sales_callhippo_connections c where c.token_hash=token_digest;
 if org is null then return false;end if;
 if lower(coalesce(event->>'activityType',event->>'type',''))<>'call' then return true;end if;
 if sid is null or length(sid) not between 1 and 180 or direction is null or direction not in ('incoming','outgoing') or status is null
 or status not in ('completed','missed','rejected','voicemail','welcome message','ivr message','unavailable','cancelled','no answer') then return true;end if;
 begin happened=coalesce(event->>'startTime',event->>'time')::timestamptz;exception when invalid_datetime_format or datetime_field_overflow then return true;end;
 if happened is null or not isfinite(happened) then return true;end if;
 ref=coalesce(event->>'crmUniqueId',event#>>'{extraParams,crmUniqueId}',event#>>'{customParams,crmUniqueId}',
 substring(event->>'customParams' from '(?:^|&)crmUniqueId=([^&]+)'));
 event=event||jsonb_strip_nulls(jsonb_build_object('from',coalesce(event->>'from',event->>'fromNumber'),'to',coalesce(event->>'to',event->>'toNumber')));
 elapsed=event->>'duration';
 if elapsed ~ '^([0-9]{1,2}:)?[0-5]?[0-9]:[0-5][0-9]$' then
  seconds=extract(epoch from (case when length(elapsed)<=5 then '00:'||elapsed else elapsed end)::interval)::int;
 end if;
 number=sales_private.call_number(case direction when 'incoming' then event->>'from' else event->>'to' end);
 if event->>'durationSeconds' ~ '^[0-9]{1,7}$' then seconds=(event->>'durationSeconds')::integer;end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo-sid:'||sid,0));
 insert into public.sales_callhippo_receipts(organization_id,call_sid,processing_version,pending_event)
 values(org,sid,1,jsonb_strip_nulls(jsonb_build_object('type','call','callSid',sid,'callType',direction,'status',status,'from',event->>'from','to',event->>'to',
 'crmUniqueId',left(ref,64),'startTime',happened,'durationSeconds',seconds,'email',address,'extraParams',jsonb_build_object('agentId',provider_agent),'recordingUrl',event->>'recordingUrl')))
 on conflict do nothing;
 select * into receipt from public.sales_callhippo_receipts r where r.organization_id=org and r.call_sid=sid for update;
 if receipt.activity_id is not null or receipt.processing_version=0 then return true;end if;
 if event->>'recordingUrl' is not null then
  update public.sales_callhippo_receipts set pending_event=pending_event||jsonb_build_object('recordingUrl',event->>'recordingUrl') where organization_id=org and call_sid=sid;
 end if;
 select * into attempt from sales_private.callhippo_attempts a where a.organization_id=org and a.call_sid=sid for update;
 matched_attempt=found;
 if matched_attempt then
  actor=attempt.actor_id;contact=attempt.contact_id;
  if direction<>'outgoing' or number is distinct from attempt.to_number or happened<attempt.created_at-interval '1 minute' then reason='attempt_mismatch';end if;
  -- A verified terminal event releases the call even when attribution needs review
  -- (for example, the contact was reassigned or a manual Call already exists).
  if reason is null then update sales_private.callhippo_attempts set state='completed',updated_at=now() where id=attempt.id;end if;
 else
  select array_agg(m.user_id) into mapped from sales_private.callhippo_agents m where m.organization_id=org and
   ((provider_agent is not null and m.provider_agent_id=provider_agent) or (address is not null and m.provider_email=address));
  if ref is not null and direction='outgoing' then
   if ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into embedded from sales_private.dial_tickets t where t.id=ref::uuid and t.organization_id=org for update;
   end if;
   if embedded.id is null or number is distinct from embedded.destination
    or (embedded.provider_sid is not null and embedded.provider_sid<>sid)
    or happened not between embedded.created_at-interval '1 minute' and embedded.created_at+interval '15 minutes'
    or (mapped is not null and (cardinality(mapped)<>1 or mapped[1]<>embedded.actor_id))
    or not exists(select from public.sales_records r where r.id=embedded.contact_id and r.organization_id=org and sales_private.call_number(r.details->>'phone')=number) then
      reason='attempt_mismatch';
   else
    actor=embedded.actor_id;contact=embedded.contact_id;
    update sales_private.dial_tickets set provider_sid=sid where id=embedded.id;
   end if;
  elsif cardinality(mapped)>1 then reason='ambiguous_agent';
  elsif cardinality(mapped)=1 then actor=mapped[1];
  else
   reason='unknown_agent';
  end if;
 end if;
 role_name=sales_private.callhippo_role(org,actor);
 if reason is null and role_name is null then reason='unknown_agent';end if;
 if reason is null and number is null then reason='invalid_number';end if;
 -- An outgoing callback can beat the API response. Do not assign it using the
 -- contact's current phone: that number may have moved to another contact while
 -- dispatch was in flight. Retain the event until its exact callSid is bound.
 if reason is null and not matched_attempt and direction='outgoing' and exists(
  select from sales_private.callhippo_attempts a where a.organization_id=org and a.actor_id=actor
   and a.call_sid is null and a.state in ('dispatching','uncertain') and a.to_number=number
 ) then reason='awaiting_call_binding';end if;
 if reason is null and not matched_attempt and embedded.id is null then
  select array_agg(r.id) into contacts from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and sales_private.call_number(r.details->>'phone')=number;
  if contacts is null then reason='no_contact';elsif cardinality(contacts)<>1 then reason='ambiguous_number';else contact=contacts[1];end if;
 end if;
 if reason is null and not exists(select from public.sales_records r where r.id=contact and r.organization_id=org and r.kind='contact' and not r.archived
   and (r.owner_id=actor or role_name in ('admin','manager')) and r.created_at<=happened+interval '1 minute') then reason='contact_not_eligible';end if;
 if reason is null then perform pg_advisory_xact_lock(hashtextextended('sales-call:'||contact::text||actor::text,0));end if;
 if reason is null and exists(select from public.sales_activities a where a.record_id=contact and a.author_id=actor and a.kind='Call' and a.details->>'source' is distinct from 'CallHippo'
   and a.occurred_at between happened-interval '1 minute' and happened+make_interval(secs=>coalesce(seconds,0))+interval '5 minutes') then reason='manual_call_review';end if;
 if reason is not null then update public.sales_callhippo_receipts set outcome=reason where organization_id=org and call_sid=sid;return true;end if;
 activity=gen_random_uuid();
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 values(activity,contact,actor,'Call',happened,'CallHippo · '||initcap(direction)||' · '||initcap(status),
 jsonb_strip_nulls(jsonb_build_object('source','CallHippo','outcome',status,'direction',direction,'duration_seconds',seconds,'call_sid',sid,'embedded_reference',embedded.id,'call_attempt_id',case when matched_attempt then attempt.id end)));
 update public.sales_callhippo_receipts set activity_id=activity,outcome='logged',pending_event=null where organization_id=org and call_sid=sid;
 if matched_attempt then update sales_private.callhippo_attempts set state='completed',activity_id=activity,updated_at=now() where id=attempt.id;end if;
 return true;
end $function$;

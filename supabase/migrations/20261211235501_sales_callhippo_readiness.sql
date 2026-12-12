-- Preparation only: no provider account, user mapping or enabled configuration is seeded.
-- Generated with the pinned CLI, then ordered after the existing manager-calls migration.
create table sales_private.callhippo_config (
 organization_id uuid primary key references public.organizations(id),
 calling_enabled boolean not null default false,
 rest_configuration_id text,
 rest_verified_at timestamptz,
 updated_at timestamptz not null default now(),
 check (not calling_enabled or (rest_configuration_id is not null and length(trim(rest_configuration_id)) between 1 and 200 and rest_verified_at is not null))
);
create table sales_private.callhippo_agents (
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null references auth.users(id),
 provider_agent_id text not null check(length(provider_agent_id) between 1 and 180 and provider_agent_id !~ '[[:space:]]'),
 provider_email text not null check(provider_email=lower(trim(provider_email)) and provider_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
 from_number text not null check(from_number ~ '^[+][1-9][0-9]{6,14}$'),
 configured_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now(),
 primary key(organization_id,user_id),
 unique(organization_id,provider_agent_id),
 unique(organization_id,provider_email)
);
create table sales_private.callhippo_attempts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 actor_id uuid not null references auth.users(id),
 contact_id uuid not null references public.sales_records(id),
 request_id uuid not null,
 provider_agent_id text not null,
 from_number text not null,
 to_number text not null,
 state text not null check(state in ('dispatching','initiated','uncertain','completed','rejected')),
 call_sid text check(length(call_sid) between 1 and 180),
 activity_id uuid references public.sales_activities(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,actor_id,request_id),
 unique(organization_id,call_sid)
);
create unique index callhippo_one_active_actor on sales_private.callhippo_attempts(organization_id,actor_id)
 where state in ('dispatching','initiated','uncertain');
create unique index callhippo_one_active_provider_agent on sales_private.callhippo_attempts(organization_id,provider_agent_id)
 where state in ('dispatching','initiated','uncertain');
create table sales_private.callhippo_outcomes (
 entry_id uuid primary key,
 actor_id uuid not null references auth.users(id),
 contact_id uuid not null references public.sales_records(id),
 payload jsonb not null,
 activity_id uuid not null references public.sales_activities(id),
 task_id uuid references public.sales_tasks(id),
 created_at timestamptz not null default now()
);
alter table sales_private.callhippo_config enable row level security;
alter table sales_private.callhippo_agents enable row level security;
alter table sales_private.callhippo_attempts enable row level security;
alter table sales_private.callhippo_outcomes enable row level security;
revoke all on sales_private.callhippo_config,sales_private.callhippo_agents,sales_private.callhippo_attempts,sales_private.callhippo_outcomes from public,anon,authenticated,anka_sales_only;

-- Old unmatched receipts stay quarantined. Only new version-1 receipts can be reconciled.
alter table public.sales_callhippo_receipts add column processing_version smallint not null default 0;
alter table public.sales_callhippo_receipts add column pending_event jsonb;

create function sales_private.callhippo_role(org uuid, actor uuid) returns text
language plpgsql stable security definer set search_path='' as $$
declare invited text; membership_role text; access text;
begin
 if actor is null or not exists(select from auth.users u where u.id=actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then return null;end if;
 select i.access_level into invited from sales_private.invitations i where i.organization_id=org and i.user_id=actor;
 if found then return case when invited in ('rep','manager') then invited end;end if;
 select m.role,a.access_level into membership_role,access from public.organization_memberships m
 left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=org and m.user_id=actor and m.member_kind='team' and m.status='active';
 return case when membership_role in ('system_owner','operations_admin') then 'admin' when access in ('manager','rep') then access end;
end $$;
revoke all on function sales_private.callhippo_role(uuid,uuid) from public,anon,authenticated,anka_sales_only;

create function public.sales_configure_callhippo_agent(org uuid, agent uuid, provider_agent_id text, provider_email text, from_number text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); number text=sales_private.call_number(from_number);
begin
 if coalesce(sales_private.callhippo_role(org,actor),'') not in ('admin','manager') then raise exception 'A Sales manager or administrator must configure the agent';end if;
 if sales_private.callhippo_role(org,agent) is null then raise exception 'Choose an active Sales user in this organization';end if;
 if provider_agent_id is null or length(trim(provider_agent_id)) not between 1 and 180 or provider_agent_id ~ '[[:space:]]'
 or provider_email is null or length(provider_email)>254 or lower(trim(provider_email)) !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or number is null then raise exception 'Verified provider agent, email and calling number required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo-map',0));
 if exists(select from sales_private.callhippo_attempts a where a.organization_id=org and (a.actor_id=agent or a.provider_agent_id=sales_configure_callhippo_agent.provider_agent_id) and a.state in ('dispatching','initiated','uncertain')) then raise exception 'Resolve the active call before changing its mapping';end if;
 insert into sales_private.callhippo_agents(organization_id,user_id,provider_agent_id,provider_email,from_number,configured_by)
 values(org,agent,provider_agent_id,lower(trim(provider_email)),number,actor)
 on conflict(organization_id,user_id) do update set provider_agent_id=excluded.provider_agent_id,provider_email=excluded.provider_email,
 from_number=excluded.from_number,configured_by=excluded.configured_by,updated_at=now();
end $$;
revoke all on function public.sales_configure_callhippo_agent(uuid,uuid,text,text,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_configure_callhippo_agent(uuid,uuid,text,text,text) to authenticated,anka_sales_only;

-- Service-only gate. This ID identifies a separately verified supported embed contract;
-- it is not an iframe URL or an invented provider authentication token.
create function public.sales_callhippo_configure(org uuid, configuration_id text, enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if enabled is null or (enabled and (configuration_id is null or length(trim(configuration_id)) not between 1 and 200)) then raise exception 'Verified embed configuration required';end if;
 insert into sales_private.callhippo_config(organization_id,calling_enabled,rest_configuration_id,rest_verified_at)
 values(org,enabled,nullif(trim(configuration_id),''),case when enabled then now() end)
 on conflict(organization_id) do update set calling_enabled=excluded.calling_enabled,rest_configuration_id=excluded.rest_configuration_id,
 rest_verified_at=excluded.rest_verified_at,updated_at=now();
end $$;
revoke all on function public.sales_callhippo_configure(uuid,text,boolean) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_callhippo_configure(uuid,text,boolean) to service_role;

create function public.sales_callhippo_readiness(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid=auth.uid(); mapped boolean; configured boolean; current_attempt jsonb;
begin
 if sales_private.callhippo_role(org,actor) is null then raise exception 'Sales access required';end if;
 select exists(select from sales_private.callhippo_agents m where m.organization_id=org and m.user_id=actor) into mapped;
 select coalesce(c.calling_enabled and c.rest_configuration_id is not null and c.rest_verified_at is not null,false) into configured
 from sales_private.callhippo_config c where c.organization_id=org;
 select jsonb_build_object('attempt_id',a.id,'contact_id',a.contact_id,'state',a.state,'call_sid',a.call_sid,'activity_id',a.activity_id)
 into current_attempt from sales_private.callhippo_attempts a where a.organization_id=org and a.actor_id=actor and a.state in ('dispatching','initiated','uncertain');
 return jsonb_build_object('agent_mapped',mapped,'calling_enabled',mapped and coalesce(configured,false) and current_attempt is null,
 'reason',case when current_attempt is not null then 'Resolve the current call before dialing again.' when not mapped then 'A manager must link your CallHippo agent.'
 when not coalesce(configured,false) then 'Calling is waiting for the configured REST dialer to be verified and enabled.' else 'Configured. Keep the CallHippo app signed in.' end,
 'active_attempt',current_attempt);
end $$;
revoke all on function public.sales_callhippo_readiness(uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_callhippo_readiness(uuid) to authenticated,anka_sales_only;

-- Only the authenticated edge adapter can claim a dispatch. A replay never dispatches again.
create function public.sales_callhippo_claim(org uuid, actor uuid, target uuid, request_id uuid, rest_configuration text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rec public.sales_records; role_name text=sales_private.callhippo_role(org,actor); mapping sales_private.callhippo_agents;
 attempt sales_private.callhippo_attempts; configured sales_private.callhippo_config; number text;
begin
 if role_name is null or request_id is null then raise exception 'Sales calling access required';end if;
 select * into rec from public.sales_records r where r.id=target and r.organization_id=org and r.kind='contact' and not r.archived for share;
 if not found or (role_name='rep' and rec.owner_id is distinct from actor) then raise exception 'Assigned contact required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo-map',0));
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo:'||actor::text,0));
 select * into attempt from sales_private.callhippo_attempts a where a.organization_id=org and a.actor_id=actor and a.request_id=sales_callhippo_claim.request_id for update;
 if found then
  if attempt.contact_id<>target then raise exception 'Request identifier belongs to another contact';end if;
  return jsonb_build_object('should_dispatch',false,'attempt_id',attempt.id,'state',attempt.state,'call_sid',attempt.call_sid);
 end if;
 select * into configured from sales_private.callhippo_config c where c.organization_id=org for share;
 if not found or configured.calling_enabled is not true or configured.rest_verified_at is null or rest_configuration is null or configured.rest_configuration_id is distinct from rest_configuration then raise exception 'Supported REST calling has not been enabled';end if;
 select * into mapping from sales_private.callhippo_agents m where m.organization_id=org and m.user_id=actor for share;
 if not found then raise exception 'CallHippo agent mapping required';end if;
 number=sales_private.call_number(rec.details->>'phone');
 if number is null then raise exception 'A valid international contact phone number is required';end if;
 if exists(select from sales_private.callhippo_attempts a where a.organization_id=org and (a.actor_id=actor or a.provider_agent_id=mapping.provider_agent_id) and a.state in ('dispatching','initiated','uncertain')) then raise exception 'Resolve the current call before dialing again';end if;
 insert into sales_private.callhippo_attempts(organization_id,actor_id,contact_id,request_id,provider_agent_id,from_number,to_number,state)
 values(org,actor,target,request_id,mapping.provider_agent_id,mapping.from_number,number,'dispatching') returning * into attempt;
 return jsonb_build_object('should_dispatch',true,'attempt_id',attempt.id,'state',attempt.state,'to_number',number,'from_number',mapping.from_number,'agent_id',mapping.provider_agent_id);
end $$;
revoke all on function public.sales_callhippo_claim(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_callhippo_claim(uuid,uuid,uuid,uuid,text) to service_role;

create or replace function public.sales_receive_callhippo_activity(token_digest text, event jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare org uuid; actor uuid; role_name text; contacts uuid[]; contact uuid; activity uuid; sid text=event->>'callSid';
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
 number=sales_private.call_number(case direction when 'incoming' then event->>'from' else event->>'to' end);
 if event->>'durationSeconds' ~ '^[0-9]{1,7}$' then seconds=(event->>'durationSeconds')::integer;end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo-sid:'||sid,0));
 insert into public.sales_callhippo_receipts(organization_id,call_sid,processing_version,pending_event)
 values(org,sid,1,jsonb_strip_nulls(jsonb_build_object('type','call','callSid',sid,'callType',direction,'status',status,'from',event->>'from','to',event->>'to',
 'startTime',happened,'durationSeconds',seconds,'email',address,'extraParams',jsonb_build_object('agentId',provider_agent),'recordingUrl',event->>'recordingUrl')))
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
  if cardinality(mapped)>1 then reason='ambiguous_agent';
  elsif cardinality(mapped)=1 then actor=mapped[1];
  else
   select array_agg(u.id) into mapped from auth.users u where lower(u.email)=address and sales_private.callhippo_role(org,u.id) is not null;
   if cardinality(mapped)=1 then actor=mapped[1];else reason='unknown_agent';end if;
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
 if reason is null and not matched_attempt then
  select array_agg(r.id) into contacts from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and sales_private.call_number(r.details->>'phone')=number;
  if contacts is null then reason='no_contact';elsif cardinality(contacts)<>1 then reason='ambiguous_number';else contact=contacts[1];end if;
 end if;
 if reason is null and not exists(select from public.sales_records r where r.id=contact and r.organization_id=org and r.kind='contact' and not r.archived
   and (r.owner_id=actor or role_name in ('admin','manager')) and r.created_at<=happened+interval '1 minute') then reason='contact_not_eligible';end if;
 if reason is null and exists(select from public.sales_activities a where a.record_id=contact and a.author_id=actor and a.kind='Call' and a.details->>'source' is distinct from 'CallHippo'
   and a.occurred_at between happened-interval '1 minute' and happened+make_interval(secs=>coalesce(seconds,0))+interval '5 minutes') then reason='manual_call_review';end if;
 if reason is not null then update public.sales_callhippo_receipts set outcome=reason where organization_id=org and call_sid=sid;return true;end if;
 activity=gen_random_uuid();
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 values(activity,contact,actor,'Call',happened,'CallHippo · '||initcap(direction)||' · '||initcap(status),
 jsonb_strip_nulls(jsonb_build_object('source','CallHippo','outcome',status,'duration_seconds',seconds,'call_sid',sid,'call_attempt_id',case when matched_attempt then attempt.id end)));
 update public.sales_callhippo_receipts set activity_id=activity,outcome='logged',pending_event=null where organization_id=org and call_sid=sid;
 if matched_attempt then update sales_private.callhippo_attempts set state='completed',activity_id=activity,updated_at=now() where id=attempt.id;end if;
 return true;
end $$;
revoke all on function public.sales_receive_callhippo_activity(text,jsonb) from public,anon,authenticated,anka_sales_only,service_role;

-- A timeout or malformed result stays uncertain. Only a definitive provider rejection
-- releases the actor; no age-based unlock or automatic provider retry is permitted.
create function public.sales_callhippo_settle(attempt_id uuid, actor uuid, result_state text, call_sid text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare attempt sales_private.callhippo_attempts; receipt public.sales_callhippo_receipts; digest text;
begin
 if result_state not in ('initiated','uncertain','rejected') or result_state is null then raise exception 'Invalid dispatch result';end if;
 select * into strict attempt from sales_private.callhippo_attempts a where a.id=attempt_id and a.actor_id=actor;
 if result_state='initiated' and call_sid is not null then
  perform pg_advisory_xact_lock(hashtextextended(attempt.organization_id::text||':callhippo-sid:'||call_sid,0));
 end if;
 select * into strict attempt from sales_private.callhippo_attempts a where a.id=attempt_id and a.actor_id=actor for update;
 if result_state='initiated' then
  if call_sid is null or length(call_sid) not between 1 and 180 or (attempt.call_sid is not null and attempt.call_sid<>call_sid) then raise exception 'Stable provider call identifier required';end if;
  update sales_private.callhippo_attempts set call_sid=sales_callhippo_settle.call_sid,
   state=case when state in ('completed','rejected') then state else 'initiated' end,updated_at=now() where id=attempt_id;
  select * into receipt from public.sales_callhippo_receipts r where r.organization_id=attempt.organization_id and r.call_sid=sales_callhippo_settle.call_sid;
  if receipt.processing_version=1 and receipt.activity_id is not null and exists(select from public.sales_activities a where a.id=receipt.activity_id and a.record_id=attempt.contact_id and a.author_id=actor) then
   update sales_private.callhippo_attempts set state='completed',activity_id=receipt.activity_id,updated_at=now() where id=attempt_id;
  elsif receipt.processing_version=1 and receipt.pending_event is not null then
   select c.token_hash into digest from public.sales_callhippo_connections c where c.organization_id=attempt.organization_id;
   perform public.sales_receive_callhippo(digest,receipt.pending_event);
  end if;
 else
  update sales_private.callhippo_attempts set state=result_state,updated_at=now() where id=attempt_id and state in ('dispatching','uncertain');
 end if;
 select * into attempt from sales_private.callhippo_attempts a where a.id=attempt_id;
 return jsonb_build_object('attempt_id',attempt.id,'state',attempt.state,'call_sid',attempt.call_sid,'activity_id',attempt.activity_id);
end $$;
revoke all on function public.sales_callhippo_settle(uuid,uuid,text,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_callhippo_settle(uuid,uuid,text,text) to service_role;

create function public.sales_save_call_outcome(entry_id uuid, target uuid, outcome text, notes text, followup_due timestamptz default null, call_activity_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); rec public.sales_records; role_name text; payload jsonb; previous sales_private.callhippo_outcomes;
 activity public.sales_activities; saved uuid; task uuid; clean_notes text=trim(coalesce(notes,''));
begin
 select * into rec from public.sales_records r where r.id=target and r.kind='contact' and not r.archived for share;
 if not found then raise exception 'Active contact required';end if;
 role_name=sales_private.callhippo_role(rec.organization_id,actor);
 if role_name is null or (role_name='rep' and rec.owner_id is distinct from actor) then raise exception 'Assigned contact required';end if;
 if entry_id is null or outcome is null or outcome not in ('Connected','No answer','Left voicemail','Busy','Wrong number','Not interested','Callback requested','Appointment booked') or length(clean_notes)>6000 then raise exception 'Choose an outcome and keep notes within 6000 characters';end if;
 if outcome in ('Callback requested','Appointment booked') and followup_due is null then raise exception 'A follow-up date is required';end if;
 if followup_due is not null and not isfinite(followup_due) then raise exception 'Valid follow-up date required';end if;
 payload=jsonb_build_object('outcome',outcome,'notes',clean_notes,'followup_due',followup_due,'call_activity_id',call_activity_id);
 perform pg_advisory_xact_lock(hashtextextended(entry_id::text||':call-outcome',0));
 select * into previous from sales_private.callhippo_outcomes o where o.entry_id=sales_save_call_outcome.entry_id;
 if found then
  if previous.actor_id<>actor or previous.contact_id<>target or previous.payload<>payload then raise exception 'Changed outcome retry';end if;
  return jsonb_build_object('activity_id',previous.activity_id,'task_id',previous.task_id);
 end if;
 perform pg_advisory_xact_lock(hashtextextended(rec.organization_id::text||':callhippo:'||actor::text,0));
 if exists(select from sales_private.callhippo_attempts a where a.organization_id=rec.organization_id and a.actor_id=actor and a.contact_id=target and a.state in ('dispatching','initiated','uncertain')) then raise exception 'Wait for the current call to finish or be reconciled';end if;
 if call_activity_id is not null then
  select * into activity from public.sales_activities a where a.id=call_activity_id and a.record_id=target and a.author_id=actor and a.kind='Call' and a.details->>'source'='CallHippo' for update;
  if not found then raise exception 'Choose your CallHippo call for this contact';end if;
  if activity.details ? 'rep_outcome' or exists(select from public.sales_tasks t where t.activity_id=call_activity_id) then raise exception 'This call already has an outcome or follow-up';end if;
  saved=activity.id;
  update public.sales_activities set details=details||jsonb_build_object('rep_outcome',outcome,'rep_notes',clean_notes,'outcome_saved_at',now()) where id=saved;
 else
  saved=entry_id;
  insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
  values(saved,target,actor,'Note',now(),outcome||case when clean_notes<>'' then ' · '||clean_notes else '' end,
   jsonb_build_object('source','Sales call outcome','rep_outcome',outcome,'rep_notes',clean_notes));
 end if;
 if followup_due is not null then
  insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at)
  values(target,saved,actor,case outcome when 'Appointment booked' then 'Founder appointment' when 'Callback requested' then 'Call back' else 'Call follow-up' end,followup_due) returning id into task;
 end if;
 insert into sales_private.callhippo_outcomes(entry_id,actor_id,contact_id,payload,activity_id,task_id) values(entry_id,actor,target,payload,saved,task);
 return jsonb_build_object('activity_id',saved,'task_id',task);
end $$;
revoke all on function public.sales_save_call_outcome(uuid,uuid,text,text,timestamptz,uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_save_call_outcome(uuid,uuid,text,text,timestamptz,uuid) to authenticated,anka_sales_only;

-- Read-only status for a stable request, scoped to the authenticated caller.
create function public.sales_callhippo_attempt_status(org uuid, request_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid=auth.uid(); attempt sales_private.callhippo_attempts;
begin
 if sales_private.callhippo_role(org,actor) is null then raise exception 'Sales access required';end if;
 select * into attempt from sales_private.callhippo_attempts a where a.organization_id=org and a.actor_id=actor and a.request_id=sales_callhippo_attempt_status.request_id;
 if not found then return null;end if;
 return jsonb_build_object('attempt_id',attempt.id,'contact_id',attempt.contact_id,'state',attempt.state,'call_sid',attempt.call_sid,'activity_id',attempt.activity_id);
end $$;
revoke all on function public.sales_callhippo_attempt_status(uuid,uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_callhippo_attempt_status(uuid,uuid) to authenticated,anka_sales_only;

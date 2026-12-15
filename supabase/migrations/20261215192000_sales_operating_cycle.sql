-- Preserve call transport evidence and use the same business outcome across writers.
create function sales_private.business_outcome(d jsonb) returns text language sql immutable set search_path='' as $$
 select coalesce(nullif(trim(d->>'rep_outcome'),''),nullif(trim(d->>'outcome'),''))
$$;
revoke all on function sales_private.business_outcome(jsonb) from public,anon,authenticated,anka_sales_only;
create or replace function sales_private.sales_declined(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select lower(sales_private.business_outcome(a.details)) in ('declined','not interested')
 from public.sales_activities a where (a.record_id=c or exists(select from public.sales_activity_links l where l.activity_id=a.id and l.record_id=c)) and lower(sales_private.business_outcome(a.details)) in ('declined','not interested','reopened')
 order by greatest(a.occurred_at,(select max(x.created_at) from sales_private.callhippo_outcomes x where x.activity_id=a.id)) desc,a.id desc limit 1),false)
$$;
-- Restrict both legacy and scoped permissive policies, including analysis.
create policy sales_recordings_manager_boundary on public.sales_call_recordings as restrictive for select to public
 using (exists(select from public.sales_activities a join public.sales_records r on r.id=a.record_id
 where a.id=sales_call_recordings.activity_id and public.sales_role(r.organization_id) in ('manager','admin')));
;
CREATE OR REPLACE FUNCTION sales_private.sales_task_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.sales_records;
begin
 if tg_op='INSERT' and new.work_type='task' and new.activity_id is not null then
 new.work_type=coalesce((select sales_private.sales_category(sales_private.business_outcome(a.details)) from public.sales_activities a where a.id=new.activity_id and a.record_id=new.record_id),'task');end if;
 if new.completed_at is null then
 select * into r from public.sales_records where id=new.record_id;
 if r.kind='contact' and (new.work_type='declined' or sales_private.sales_declined(r.id) or
 (new.work_type in ('promise','retry','interested','first','nurture') and
 (sales_private.sales_declined(r.id) or sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone'))))
 then raise exception 'Review the decline or contact preference before scheduling';end if;
 end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_work_action(target uuid, request_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 r public.sales_records; actor uuid=auth.uid(); access_name text; manager boolean; op text=p->>'op';
 t public.sales_tasks; m sales_private.sales_meetings; prior sales_private.sales_commands;
 due timestamptz=nullif(p->>'due','')::timestamptz; note text=nullif(trim(p->>'note'),'');
 outcome text=nullif(p->>'outcome',''); category text=sales_private.sales_category(outcome);
 who uuid=nullif(p->>'owner','')::uuid; kind text='Note'; msg text; meta jsonb='{}'; next_label text=nullif(trim(p->>'next'),'');
 ch text=p->>'channel'; newdeal uuid; dest uuid; zone_name text=p->>'zone';
begin
 if actor is null or request_id is null or octet_length(p::text)>32000 then raise exception 'Invalid request';end if;
 select * into strict r from public.sales_records where id=target and sales_records.kind='contact' and not archived for update;
 access_name=public.sales_role(r.organization_id);
 manager=coalesce(access_name in ('manager','admin'),false);
 if not manager and (access_name is distinct from 'rep' or actor is distinct from r.owner_id) then raise exception 'Assigned contact required';end if;
 insert into sales_private.sales_commands(actor,request,contact,payload) values(actor,request_id,target,p) on conflict do nothing;
 if not found then
 select * into strict prior from sales_private.sales_commands c where c.actor=auth.uid() and c.request=request_id;
 if prior.contact<>target or prior.payload<>p then raise exception 'Request changed';end if;
 return request_id;
 end if;
 if due is not null and not isfinite(due) then raise exception 'Invalid date';end if;
 dest=coalesce(r.owner_id,actor);
 if nullif(p->>'task','') is not null then
 if op not in ('log','reschedule','book','complete') then raise exception 'Invalid task operation';end if;
 select * into strict t from public.sales_tasks where id=(p->>'task')::uuid and record_id=target and completed_at is null for update;
 if (not manager and t.assignee_id<>actor) or t.due_at is distinct from (p->>'original')::timestamptz then raise exception 'Task changed. Refresh before saving';end if;
 dest=t.assignee_id;
 if op<>'reschedule' then update public.sales_tasks set completed_at=clock_timestamp() where id=t.id;end if;
 end if;
 if op='transfer' then
 if note is null then raise exception 'Enter the transfer reason';end if;
 if not manager or r.owner_id is distinct from nullif(p->>'previous','')::uuid or not exists(select from sales_private.contact_agents(r.organization_id) a where a.id=who)
 then raise exception 'Check assignment and active agent';end if;
 if sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone') and sales_private.sales_stopped(r.organization_id,r.id,r.details,'email') then raise exception 'Contact suppressed';end if;
 update public.sales_records set owner_id=who where id=target;
 update public.sales_tasks set assignee_id=who where record_id=target and completed_at is null and assignee_id=r.owner_id;
 return request_id;
 elsif op='decision' then
 select * into strict m from sales_private.sales_meetings where id=(p->>'meeting')::uuid and contact=target and deal is not null for update;
 if actor<>m.closer or m.revision is distinct from (p->>'revision')::int or note is null then raise exception 'Closer, current revision and decision note required';end if;
 perform 1 from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.id=m.deal and d.owner_id=actor and d.organization_id=r.organization_id and not d.archived and s.outcome='open' for update of d;
 if not found then raise exception 'Choose your open deal';end if;
 if coalesce(p->>'decision','') not in ('proposal','nurture','lost','won') then raise exception 'Select decision';end if;
 if p->>'decision' in ('proposal','nurture') and due is null then raise exception 'Set next action date';end if;
 if p->>'decision' in ('lost','won') then
 select s.id into strict newdeal from public.sales_stages s join public.sales_stages old on s.pipeline_id=old.pipeline_id join public.sales_records d on d.stage_id=old.id
 where d.id=m.deal and not s.retired and s.outcome=p->>'decision' order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,stage_id),
 details=details||jsonb_strip_nulls(jsonb_build_object('decision',p->>'decision','decision_note',note,
 'proposal_sent',case when p->>'decision'='proposal' then now() end,'closed_at',case when newdeal is not null then now() end,
 'loss_reason',case when p->>'decision'='lost' then note end,'expected close date',case when newdeal is null then due::date end))
 where id=m.deal;
 update public.sales_tasks set completed_at=now() where record_id=m.deal and work_type='proposal' and completed_at is null;
 if newdeal is null then
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(m.deal,actor,case when p->>'decision'='proposal' then 'Follow up on proposal' else 'Review nurture' end,due,'proposal');
 end if;
 update sales_private.sales_meetings set revision=revision+1 where id=m.id;
 msg='Deal · '||(p->>'decision');meta=jsonb_build_object('deal_id',m.deal,'decision',p->>'decision');
 elsif op='stop' then
 if ch is null or ch not in ('all','phone','email') then raise exception 'Select channel';end if;
 insert into sales_private.sales_stops values(target,r.organization_id,ch,sales_private.sales_keys(r.details),actor,now()) on conflict do nothing;
 update public.sales_records set details=details||jsonb_build_object(case ch when 'all' then 'do_not_contact' when 'phone' then 'phone_stop' else 'do_not_email' end,true) where id=target;
 msg='Do not contact · '||ch;
 elsif op='reopen' then
 if not manager or note is null or not sales_private.sales_declined(target) then raise exception 'Manager review and reason required';end if;
 msg='Reopened';meta=jsonb_build_object('outcome','Reopened');
 elsif op='reschedule' then
 if t.id is null or due is null or note is null then raise exception 'Task, new time and reason required';end if;
 update public.sales_tasks set due_at=due where id=t.id;
 msg='Rescheduled · '||t.title;
 elsif op in ('complete','log') then
 if op='complete' and (t.id is null or note is null) then raise exception 'Record the result first';end if;
 if outcome='Appointment booked' then raise exception 'Use the booking form';end if;
 if op='log' then kind=coalesce(p->>'kind','Note');end if;
 if op='log' and nullif(p->>'provider','') is not null then
 if kind<>'Call' or outcome is null then raise exception 'Select Call and a business outcome';end if;
 perform public.sales_save_call_outcome(request_id,target,outcome,coalesce(note,''),due,(p->>'provider')::uuid);
 return request_id;
 end if;
 if outcome='Not interested' and (due is not null or next_label is not null) then raise exception 'Declines cannot include a retry';end if;
 if (next_label is not null or category in ('promise','interested','nurture')) and due is null then raise exception 'Choose a follow-up time';end if;
 if due is not null and (sales_private.sales_declined(target) or sales_private.sales_stopped(r.organization_id,target,r.details,'phone')) then raise exception 'Resolve contact restrictions first';end if;
 msg=coalesce(outcome,case when op='complete' then 'Completed · '||t.title end);
 if msg is null and note is null then raise exception 'Add a result or note';end if;
 meta=jsonb_strip_nulls(jsonb_build_object('outcome',outcome,'task_closed',t.id,'direction',case when kind='Call' then p->>'direction' end));
 if nullif(zone_name,'') is not null then
 if not exists(select from pg_catalog.pg_timezone_names where name=zone_name) then raise exception 'Check prospect time zone';end if;
 update public.sales_records set details=details||jsonb_build_object('prospect_zone',zone_name) where id=target;
 end if;
 elsif op='confirm' then
 select * into strict m from sales_private.sales_meetings where id=(p->>'meeting')::uuid and contact=target for update;
 if m.state<>'accepted' or m.invite='confirmed' or m.revision is distinct from (p->>'revision')::int or (actor<>m.closer and actor<>m.booked_by) or note is null or coalesce(p->>'link','') !~ '^https://[^[:space:]]+$' then raise exception 'Accepted meeting, confirmation evidence and event URL required';end if;
 update sales_private.sales_meetings set invite='confirmed',link=p->>'link',revision=revision+1 where id=m.id;
 kind='Meeting';msg='Prospect confirmed';meta=jsonb_build_object('meeting',m.id,'event','confirm','booked_by',m.booked_by);
 elsif op in ('book','move','accept','cancel','held','missed','qualify') then
 if op<>'book' then
 select * into strict m from sales_private.sales_meetings where contact=target and id=(p->>'meeting')::uuid for update;
 if m.revision is distinct from (p->>'revision')::int then raise exception 'Meeting changed. Reload first';end if;
 if op in ('accept','held','missed','qualify') and m.closer<>actor then raise exception 'Only the named closer can record this result';end if;
 if op in ('move','cancel') and not (manager or actor=m.booked_by) then raise exception 'Booking agent or manager required';end if;
 if op<>'qualify' and m.state not in ('pending','accepted') then raise exception 'Meeting already resolved';end if;
 end if;
 kind='Meeting';
 if op in ('book','move') then
 if p->>'invite'='confirmed' and nullif(trim(p->>'link'),'') is null then raise exception 'Add the confirmed calendar or meeting URL';end if;
 if sales_private.sales_stopped(r.organization_id,target,r.details,'phone') and sales_private.sales_stopped(r.organization_id,target,r.details,'email') or sales_private.sales_declined(target) then raise exception 'Contact restricted';end if;
 if not exists(select from pg_catalog.pg_timezone_names where name=zone_name) or coalesce(sales_private.callhippo_role(r.organization_id,who),'') not in ('manager','admin')
 or coalesce(p->>'invite','') not in ('pending','sent','confirmed') or (coalesce(p->>'link','')<>'' and p->>'link' !~ '^https://[^[:space:]]+$')
 or coalesce(trim(p->>'problem'),'')='' or coalesce(trim(p->>'answer'),'')='' or coalesce(trim(p->>'step'),'')='' then raise exception 'Check closer, time zone, link and discovery brief';end if;
 if op='book' then
 insert into sales_private.sales_meetings(id,org,contact,booked_by,closer,starts,ends,zone,link,invite,problem,answer,next_step)
 values(request_id,r.organization_id,target,actor,who,due,(p->>'end')::timestamptz,zone_name,p->>'link',p->>'invite',p->>'problem',p->>'answer',p->>'step') returning * into m;
 else
 update sales_private.sales_meetings set starts=due,ends=(p->>'end')::timestamptz,closer=who,zone=zone_name,link=p->>'link',invite=p->>'invite',
 problem=p->>'problem',answer=p->>'answer',next_step=p->>'step',state='pending',accepted_at=null,revision=revision+1 where id=m.id returning * into m;
 end if;
 msg='Awaiting closer · '||m.starts::text;
 elsif op='qualify' then
 if m.state<>'held' or m.deal is not null or note is null or due is null then raise exception 'Held discovery, decision date and scope required';end if;
 if nullif(p->>'deal','') is not null then
 select id into strict newdeal from public.sales_records where id=(p->>'deal')::uuid and organization_id=r.organization_id and sales_records.kind='deal' and not archived and owner_id=actor for update;
 else
 if coalesce(p->>'currency','') !~ '^[A-Z]{3}$' or coalesce(p->>'amount','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Check value and currency';end if;
 insert into public.sales_records(organization_id,kind,name,owner_id,details) values(r.organization_id,'deal',left(r.name||' · Discovery',300),actor,
 jsonb_build_object('amount',p->>'amount','currency',p->>'currency','description',note,'expected close date',due::date,'source',coalesce(r.details->>'source',r.details->>'acquisition_source'),'originating_rep',m.booked_by,'meeting',m.id)) returning id into newdeal;
 end if;
 insert into public.sales_relations(record_id,related_id,relation) values(newdeal,target,'contact') on conflict do nothing;
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(newdeal,actor,'Confirm proposal decision',due,'proposal');
 update sales_private.sales_meetings set deal=newdeal,revision=revision+1 where id=m.id;
 msg='Discovery qualified · deal linked';
 else
 if op='accept' and (m.state<>'pending') then raise exception 'Check meeting state';end if;
 if op in ('held','missed') and (m.state<>'accepted' or note is null) then raise exception 'Acceptance and result required';end if;
 if op='missed' and due is null then raise exception 'Choose a recovery time';end if;
 update sales_private.sales_meetings set state=case op when 'accept' then 'accepted' when 'cancel' then 'cancelled' else op end,
 accepted_at=case when op='accept' then now() else accepted_at end,result=note,revision=revision+1 where id=m.id returning * into m;
 msg='Meeting · '||m.state;
 end if;
 meta=jsonb_build_object('meeting',m.id,'event',op,'booked_by',m.booked_by,'closer',m.closer);
 else raise exception 'Unknown action';end if;
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 values(request_id,target,actor,kind,clock_timestamp(),concat_ws(' · ',msg,note),meta);
 if due is not null and op in ('complete','log','missed') then
 insert into public.sales_tasks(record_id,assignee_id,activity_id,title,due_at,work_type) values(target,dest,request_id,case when op='missed' then 'Recover missed meeting' else coalesce(next_label,'Follow up') end,due,case when op='missed' then 'task' else category end);
 end if;
 return request_id;
end $function$
;
create function sales_private.sales_call_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='Call' then
 perform pg_advisory_xact_lock(hashtextextended('sales-call:'||new.record_id::text||new.author_id::text,0));
 if new.details->>'source' is distinct from 'CallHippo' and exists(select from public.sales_activities a where a.record_id=new.record_id and a.author_id=new.author_id and a.kind='Call' and a.details->>'source'='CallHippo'
 and new.occurred_at between a.occurred_at-interval '1 minute' and a.occurred_at+make_interval(secs=>coalesce((a.details->>'duration_seconds')::int,0))+interval '5 minutes')
 then raise exception 'A provider call already exists. Select that call to record its outcome.';end if;
 end if;
 return new;
end $$;
revoke all on function sales_private.sales_call_guard() from public,anon,authenticated,anka_sales_only;
create trigger sales_call_guard before insert on public.sales_activities for each row execute function sales_private.sales_call_guard();;
CREATE OR REPLACE FUNCTION public.sales_receive_callhippo_activity(token_digest text, event jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if reason is null and not matched_attempt then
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
 jsonb_strip_nulls(jsonb_build_object('source','CallHippo','outcome',status,'direction',direction,'duration_seconds',seconds,'call_sid',sid,'call_attempt_id',case when matched_attempt then attempt.id end)));
 update public.sales_callhippo_receipts set activity_id=activity,outcome='logged',pending_event=null where organization_id=org and call_sid=sid;
 if matched_attempt then update sales_private.callhippo_attempts set state='completed',activity_id=activity,updated_at=now() where id=attempt.id;end if;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_callhippo_claim(org uuid, actor uuid, target uuid, request_id uuid, rest_configuration text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if sales_private.sales_stopped(org,rec.id,rec.details,'phone') or sales_private.sales_declined(rec.id) then raise exception 'Calling restricted';end if;
 number=sales_private.call_number(rec.details->>'phone');
 if number is null then raise exception 'A valid international contact phone number is required';end if;
 if exists(select from sales_private.callhippo_attempts a where a.organization_id=org and (a.actor_id=actor or a.provider_agent_id=mapping.provider_agent_id) and a.state in ('dispatching','initiated','uncertain')) then raise exception 'Resolve the current call before dialing again';end if;
 if (select count(*) from public.sales_records where organization_id=org and kind='contact' and not archived and sales_private.call_number(details->>'phone')=number)<>1 then raise exception 'Review shared number';end if;
 insert into sales_private.callhippo_attempts(organization_id,actor_id,contact_id,request_id,provider_agent_id,from_number,to_number,state)
 values(org,actor,target,request_id,mapping.provider_agent_id,mapping.from_number,number,'dispatching') returning * into attempt;
 return jsonb_build_object('should_dispatch',true,'attempt_id',attempt.id,'state',attempt.state,'to_number',number,'from_number',mapping.from_number,'agent_id',mapping.provider_agent_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_acquisition_status(org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb=sales_private.sales_acquisition_status(org); p sales_private.acquisition_policies;
 x sales_private.extra_leads; n int; spent int; job uuid;
begin
 if not (s->>'enabled')::boolean then return s; end if;
 select * into strict p from sales_private.acquisition_policies where org_id=org and agent_id=auth.uid();
 select * into x from sales_private.extra_leads where org_id=org and agent=auth.uid() and work_day=(s->>'day')::date;
 n=(s->>'allowance')::int;
 if extract(isodow from (s->>'day')::date)::int=any(p.weekdays) and x.decision='approved' then n=n+x.requested; end if;
 select coalesce(sum(reserved_mills),0) into spent from sales_private.lead_searches where org_id=org and agent=auth.uid()
   and created_at >= (date_trunc('day',now() at time zone 'UTC') at time zone 'UTC');
 select id into job from sales_private.lead_searches where org_id=org and agent=auth.uid()
   and phase in ('reserved','starting','running','staged') order by created_at desc limit 1;
 return s||jsonb_build_object('allowance',n,'remaining',greatest(0,n-(s->>'claimed')::int),'generation',p.generation_enabled,
 'state',p.generation_state,'search_listings_left',greatest(0,(120-spent)/6),'job',job,'extra',x.decision);
end $function$
;
CREATE OR REPLACE FUNCTION sales_private.sales_acquisition_status(org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; claimed int; interested int; allowance int; local_day date;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if not found or not policy.enabled then return jsonb_build_object('enabled',false,'remaining',0); end if;
  local_day=(now() at time zone policy.timezone)::date;
  select count(*) into claimed from sales_private.acquisition_grants g where g.org_id=org and g.agent_id=actor
    and g.granted_at >= (local_day::timestamp at time zone policy.timezone)
    and g.granted_at < ((local_day+1)::timestamp at time zone policy.timezone);
  select count(*) into interested from public.sales_records r
  cross join lateral (select a.id, a.occurred_at, coalesce(sales_private.business_outcome(a.details),split_part(a.summary,' · ',1)) as disposition
    from public.sales_activities a where a.record_id=r.id and coalesce(sales_private.business_outcome(a.details),split_part(a.summary,' · ',1))
    in ('Interested','Appointment booked','Not interested') order by a.occurred_at desc,a.id desc limit 1) latest
  where r.organization_id=org and r.owner_id=actor and r.kind='contact' and not r.archived
    and not sales_private.prospect_blocked(r.details) and latest.disposition='Interested'
    and exists(select from public.sales_tasks t where t.record_id=r.id and t.completed_at is null and t.assignee_id=actor
      and (t.activity_id=latest.id or t.due_at>=latest.occurred_at and t.title<>'Initial call'));
  allowance=case when not extract(isodow from local_day)::int=any(policy.weekdays) then 0
    when interested>=policy.interest_threshold then policy.reduced_limit else policy.normal_limit end;
  return jsonb_build_object('enabled',true,'allowance',allowance,'claimed',claimed,'remaining',greatest(0,allowance-claimed),
    'interested',interested,'city',policy.city,'sector',policy.sector,'day',local_day,'timezone',policy.timezone);
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_save_call_outcome(entry_id uuid, target uuid, outcome text, notes text, followup_due timestamp with time zone DEFAULT NULL::timestamp with time zone, call_activity_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); rec public.sales_records; role_name text; payload jsonb; previous sales_private.callhippo_outcomes;
 activity public.sales_activities; saved uuid; task uuid; clean_notes text=trim(coalesce(notes,''));
begin
 select * into rec from public.sales_records r where r.id=target and r.kind='contact' and not r.archived for share;
 if not found then raise exception 'Active contact required';end if;
 role_name=sales_private.callhippo_role(rec.organization_id,actor);
 if role_name is null or (role_name='rep' and rec.owner_id is distinct from actor) then raise exception 'Assigned contact required';end if;
 if entry_id is null or outcome is null or outcome not in ('Interested','Nurture','Connected','No answer','Left voicemail','Busy','Wrong number','Not interested','Callback requested','Appointment booked') or length(clean_notes)>6000 then raise exception 'Choose an outcome and keep notes within 6000 characters';end if;
 if outcome='Not interested' and followup_due is not null then raise exception 'Declines cannot create a retry';end if;
 if outcome in ('Interested','Nurture','Callback requested','Appointment booked') and followup_due is null then raise exception 'A follow-up date is required';end if;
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
end $function$
;

-- All notices stay inside Anka. The regular Sales workspace reads only its own alerts.
create unique index sales_one_active_alert on public.notifications(user_id,entity_type,entity_id)
 where archived_at is null and entity_type in ('sales_due','sales_late','sales_meeting','sales_acceptance','sales_inquiry','sales_kickoff');
CREATE OR REPLACE FUNCTION public.sales_task_reminder()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid;
begin
 if tg_op='UPDATE' and (old.assignee_id,old.due_at,old.completed_at) is not distinct from (new.assignee_id,new.due_at,new.completed_at) then return new;end if;
 select organization_id into strict org from public.sales_records where id=new.record_id;
 update public.notifications set archived_at=now() where organization_id=org and entity_type='sales_task' and entity_id=new.id and archived_at is null;
 update public.notifications set archived_at=now() where entity_type in ('sales_due','sales_late') and entity_id=new.id and archived_at is null;
 if new.completed_at is null and not sales_private.sales_declined(new.record_id) then
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 values(org,new.assignee_id,'task_assigned','Sales follow-up','Due '||to_char(new.due_at at time zone 'UTC','YYYY-MM-DD HH24:MI')||' UTC','sales_task',new.id,'/sphere/sales?record='||new.record_id::text);
 end if;
 return new;
end $function$

;
create function sales_private.sales_meeting_alert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.notifications set archived_at=now() where entity_type in ('sales_meeting','sales_acceptance') and entity_id=new.id and archived_at is null;
 if new.state in ('pending','accepted','cancelled','missed') then
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 select new.org,x,'review_required',case when new.state='pending' then 'Meeting awaiting acceptance' when new.state='accepted' and new.invite='confirmed' then 'Prospect confirmed' when new.state='accepted' then 'Closer accepted · verify invitation' else 'Meeting '||new.state end,
 to_char(new.starts at time zone new.zone,'Mon DD HH24:MI')||' '||new.zone,'sales_meeting',new.id,'/sphere/sales?record='||new.contact
 from (select distinct unnest(array[new.booked_by,new.closer]) x) u
 where sales_private.callhippo_role(new.org,x) in ('manager','admin') or exists(select from public.sales_records where id=new.contact and owner_id=x)
 on conflict do nothing;
 end if;
 return new;
end $$;
create trigger sales_meeting_alert after insert or update of state,starts,invite on sales_private.sales_meetings for each row execute function sales_private.sales_meeting_alert();
create function sales_private.sales_tick() returns void language plpgsql security definer set search_path='' as $$
begin
 if not pg_try_advisory_xact_lock(hashtextextended('sales:tick',0)) then return;end if;
 update public.notifications n set archived_at=now() where n.entity_type in ('sales_due','sales_late','sales_task') and n.archived_at is null and not exists
 (select from public.sales_tasks t join public.sales_records r on r.id=t.record_id where t.id=n.entity_id and not r.archived and t.completed_at is null and not sales_private.sales_declined(r.id) and not sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone'));
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 select r.organization_id,z.recipient,'task_assigned',case when z.typ='sales_late' then 'Overdue team commitment' when t.work_type='promise' or sales_private.business_outcome(a.details)='Callback requested' then 'Promised callback due' else 'Sales follow-up due' end,
 left(t.title,140),z.typ,t.id,'/sphere/sales?record='||r.id
 from public.sales_tasks t join public.sales_records r on r.id=t.record_id
 left join public.sales_activities a on a.id=t.activity_id
 cross join lateral (select t.assignee_id recipient,'sales_due' typ union all
 select i.user_id,'sales_late' from sales_private.invitations i where i.organization_id=r.organization_id and i.access_level='manager' and i.user_id is not null and i.user_id<>t.assignee_id and t.due_at<now()-interval '15 minutes') z
 where not r.archived and t.completed_at is null and t.due_at<=now() and not sales_private.sales_declined(r.id)
 and not sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone')
 and (z.recipient=r.owner_id or sales_private.callhippo_role(r.organization_id,z.recipient) in ('admin','manager'))
 and not exists(select from public.notifications n where n.entity_type=z.typ and n.user_id=z.recipient and n.entity_id=t.id and n.archived_at is null)
 on conflict do nothing;
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 select m.org,i.user_id,'review_required','Unaccepted meeting','Check the assigned closer','sales_acceptance',m.id,'/sphere/sales?record='||m.contact
 from sales_private.sales_meetings m join sales_private.invitations i on i.organization_id=m.org and i.access_level='manager' and i.user_id is not null
 where m.state='pending' and m.starts<=now()+interval '1 hour' on conflict do nothing;
 perform sales_private.prepare_contacts();
end $$;
revoke all on function sales_private.sales_tick(),sales_private.sales_meeting_alert() from public,anon,authenticated,anka_sales_only;

-- Only an existing won-deal receipt can be packaged. Acceptance never grants project access.
create table sales_private.delivery_intake(
 deal uuid primary key references public.sales_handoffs(deal_id),project uuid not null references public.projects(id),
 org uuid not null,receiver uuid not null,package jsonb not null,sent_by uuid not null,sent_at timestamptz not null default now(),
 accepted_at timestamptz,kickoff uuid references public.tasks(id),due date not null);
alter table sales_private.delivery_intake enable row level security;
revoke all on sales_private.delivery_intake from public,anon,authenticated,anka_sales_only,anka_design_only;

create function public.sales_delivery(op text, target uuid default null, input jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); d public.sales_records; h public.sales_handoffs; packet sales_private.delivery_intake; recipient uuid; snapshot jsonb; kickoff_id uuid; newdeal uuid; note text; due timestamptz;
begin
 if actor is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 if op='inbox' then
 return coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('project_name',p.name) order by i.sent_at desc)
 from sales_private.delivery_intake i join public.projects p on p.id=i.project
 join private.sphere_eligible_managers e on e.project_id=i.project and e.user_id=actor and e.organization_id=i.org
 where i.receiver=actor),'[]');
 end if;
 if op='accept' then
 select * into strict packet from sales_private.delivery_intake i where i.deal=target and i.receiver=actor and exists(select from private.sphere_eligible_managers e where e.project_id=i.project and e.user_id=actor and e.organization_id=i.org) for update;
 if packet.accepted_at is not null then return to_jsonb(packet);end if;
 if not exists(select from public.sales_records r join public.sales_stages s on r.stage_id=s.id where r.id=target and not r.archived and s.outcome='won') then raise exception 'Opportunity no longer won';end if;
 insert into public.tasks(organization_id,project_id,user_id,created_by,department_id,assigned_to,title,status,due_date,description,priority)
 values(packet.org,packet.project,actor,actor,'marketing',actor,'Kickoff · confirm scope, milestones and owners','ready',packet.due,
 left(concat_ws(E'\n',packet.package->>'scope',packet.package->>'commitments','Confirm deliverables, owners and dates before release.'),3000),'high') returning id into kickoff_id;
 update sales_private.delivery_intake set accepted_at=now(),kickoff=kickoff_id where deal=target returning * into packet;
 update public.notifications set archived_at=now() where entity_type='sales_kickoff' and entity_id=target and archived_at is null;
 return to_jsonb(packet);
 end if;
 select * into strict d from public.sales_records where id=target and kind='deal' and not archived for update;
 if coalesce(public.sales_role(d.organization_id),'') not in ('manager','admin') then raise insufficient_privilege;end if;
 select * into h from public.sales_handoffs where deal_id=target;
 select * into packet from sales_private.delivery_intake where deal=target;
 if op='details' then
 return jsonb_build_object('deal',to_jsonb(d),'stage',(select outcome from public.sales_stages where id=d.stage_id),'receipt',h.project_id,'delivery',to_jsonb(packet),
 'tasks',(select jsonb_agg(to_jsonb(t) order by due_at) from public.sales_tasks t where t.record_id=target and completed_at is null),
 'documents',(select jsonb_agg(jsonb_build_object('id',id,'title',title,'url',url)) from public.sales_document_links where record_id=target),
 'meetings',(select jsonb_agg(jsonb_build_object('id',id,'problem',problem,'answer',answer,'next',next_step,'result',result,'date',starts)) from sales_private.sales_meetings where deal=target),
 'receivers',(select jsonb_agg(jsonb_build_object('id',e.user_id,'name',coalesce(nullif(f.full_name,''),u.email))) from private.sphere_eligible_managers e join auth.users u on u.id=e.user_id left join public.profiles f on f.id=e.user_id where e.project_id=h.project_id and e.organization_id=d.organization_id));
 end if;
 if op='decision' then
 note=nullif(trim(input->>'note'),'');due=(input->>'due')::timestamptz;
 if (actor is distinct from d.owner_id and public.sales_role(d.organization_id)<>'admin') or note is null or not isfinite(due) or d.updated_at is distinct from (input->>'version')::timestamptz or not exists(select from public.sales_stages where id=d.stage_id and outcome='open') then raise exception 'Check owner, decision evidence and open stage. Refresh before saving.';end if;
  if coalesce(input->>'decision','') not in ('proposal','nurture','lost','won') then raise exception 'Select decision';end if;
 if input->>'decision' in ('proposal','nurture') and due is null then raise exception 'Set next action date';end if;
 if input->>'decision' in ('lost','won') then
 select s.id into strict newdeal from public.sales_stages s join public.sales_stages old on s.pipeline_id=old.pipeline_id join public.sales_records d on d.stage_id=old.id
 where d.id=target and not s.retired and s.outcome=input->>'decision' order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,stage_id),
 details=details||jsonb_strip_nulls(jsonb_build_object('decision',input->>'decision','decision_note',note,
 'proposal_sent',case when input->>'decision'='proposal' then now() end,'closed_at',case when newdeal is not null then now() end,
 'loss_reason',case when input->>'decision'='lost' then note end,'expected close date',case when newdeal is null then due::date end))
 where id=target;
 update public.sales_tasks set completed_at=now() where record_id=target and work_type='proposal' and completed_at is null;
 if newdeal is null then
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(target,actor,case when input->>'decision'='proposal' then 'Follow up on proposal' else 'Review nurture' end,due,'proposal');
 end if;

 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details) values(gen_random_uuid(),target,actor,'Note',now(),left('Decision · '||(input->>'decision')||' · '||note,1000),jsonb_build_object('decision',input->>'decision'));
 return '{"saved":true}';
 end if;
 if op='next' then
 if d.owner_id is distinct from actor and public.sales_role(d.organization_id)<>'admin' then raise insufficient_privilege;end if;
 if nullif(trim(input->>'title'),'') is null or (input->>'due') is null or not isfinite((input->>'due')::timestamptz) then raise exception 'Task and deadline required';end if;
 insert into public.sales_tasks(id,record_id,assignee_id,title,due_at,work_type) values((input->>'id')::uuid,target,actor,left(input->>'title',240),(input->>'due')::timestamptz,'proposal') on conflict(id) do nothing;
 return '{"saved":true}';
 elsif op='finish' then
 update public.sales_tasks set completed_at=now() where id=(input->>'id')::uuid and record_id=target and completed_at is null and (assignee_id=actor or public.sales_role(d.organization_id)='admin');
 if not found then raise exception 'Check responsibility and refresh';end if;
 return '{"saved":true}';
 elsif op='submit' and public.sales_role(d.organization_id)='admin' then
 if packet.deal is not null then return to_jsonb(packet);end if;
 recipient=(input->>'receiver')::uuid;
 if h.project_id is null or not exists(select from public.sales_stages where id=d.stage_id and outcome='won') or not exists(select from private.sphere_eligible_managers e where e.project_id=h.project_id and e.organization_id=d.organization_id and e.user_id=recipient)
 or nullif(trim(input->>'commitments'),'') is null or nullif(trim(input->>'scope'),'') is null or nullif(trim(input->>'stakeholders'),'') is null or octet_length(input::text)>24000 then raise exception 'Check won handoff, project manager, stakeholders and scope';end if;
 snapshot=jsonb_build_object('opportunity',d.name,'source',d.details->>'source','scope',input->>'scope','commitments',input->>'commitments','stakeholders',input->>'stakeholders','brief',h.brief,
 'discovery',(select jsonb_agg(jsonb_build_object('id',id,'problem',problem,'answer',answer,'next',next_step,'result',result,'date',starts)) from sales_private.sales_meetings where deal=d.id),
 'documents',(select jsonb_agg(jsonb_build_object('title',l.title,'url',l.url)) from public.sales_document_links l where l.record_id=d.id and (input->'documents') ? l.id::text and l.url like 'https://%'));
 insert into sales_private.delivery_intake(deal,project,org,receiver,package,sent_by,due) values(target,h.project_id,d.organization_id,recipient,snapshot,actor,(input->>'due')::date) returning * into packet;
 insert into public.notifications(organization_id,project_id,user_id,type,title,body,entity_type,entity_id,action_url)
 values(d.organization_id,h.project_id,recipient,'review_required','Delivery acceptance requested',left(d.name,140),'sales_kickoff',target,'/sphere/sales');
 return to_jsonb(packet);
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.sales_delivery(text,uuid,jsonb) from public,anon;
grant execute on function public.sales_delivery(text,uuid,jsonb) to authenticated,anka_sales_only,anka_design_only;

-- Persist work independently of browser sessions. No paid search or language model calls.
create table sales_private.preparation(contact uuid primary key references public.sales_records(id), org uuid not null,actor uuid not null,
 ticket uuid unique, state text not null default 'queued',started timestamptz,tries int not null default 0,report jsonb,source text,finished timestamptz);
alter table sales_private.preparation enable row level security;
revoke all on sales_private.preparation from public,anon,authenticated,anka_sales_only;
create function sales_private.prepare_contacts() returns void language plpgsql security definer set search_path='' as $$
declare job record; key_id uuid;
begin
 insert into sales_private.preparation(contact,org,actor,source)
 select r.id,r.organization_id,r.owner_id,coalesce(nullif(r.details->>'company_website',''),r.details->>'website')
 from public.sales_records r where r.kind='contact' and not r.archived and r.owner_id is not null
 and (exists(select from sales_private.acquisition_grants g where g.contact_id=r.id) or exists(select from sales_private.prospects p where p.contact_id=r.id and p.state='assigned'))
 and not exists(select from sales_private.preparation p where p.contact=r.id)
 on conflict do nothing;
 update sales_private.preparation set state=case when tries>=2 then 'review' else 'queued' end,ticket=null
 where state in ('sent','running') and started<now()-interval '5 minutes';
 for job in select p.* from sales_private.preparation p where p.state='queued' order by p.tries,p.contact limit 4 for update skip locked loop
 if job.source is null or not exists(select from public.sales_records r where r.id=job.contact and not r.archived and r.owner_id=job.actor and not sales_private.sales_declined(r.id) and not sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone')) then
 update sales_private.preparation set state='review' where contact=job.contact; continue;
 end if;
 key_id=gen_random_uuid();
 update sales_private.preparation set state='sent',started=now(),ticket=key_id,tries=tries+1 where contact=job.contact;
 perform net.http_post(url:='https://fhoxaogfjszftoqtnbav.supabase.co/functions/v1/sales-site-prep',body:=jsonb_build_object('ticket',key_id),timeout_milliseconds:=35000);
 end loop;
end $$;
create function public.sales_prepare_site(key_id uuid, result jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare j sales_private.preparation; r public.sales_records;
begin
 select * into strict j from sales_private.preparation where ticket=key_id and started>now()-interval '4 minutes' for update;
 select * into strict r from public.sales_records where id=j.contact and organization_id=j.org and owner_id=j.actor and not archived and not sales_private.sales_stopped(j.org,id,details,'phone') and not sales_private.sales_declined(id);
 if j.state='sent' and result is null then
 update sales_private.preparation set state='running' where contact=j.contact;
 return jsonb_build_object('website',j.source,'company',coalesce(r.details->>'company_name',r.details->>'company'),'phone',r.details->>'main_phone','city',r.details->>'city','address',r.details->>'address');
 elsif j.state='running' and result is not null and octet_length(result::text)<30000 then
 update sales_private.preparation set state=case when result#>>'{pitch,opener}' is not null and result#>>'{pitch,url}' like 'https://%' and result#>>'{pitch,quote}' is not null and jsonb_array_length(result->'pages')>0 then 'ready' else 'review' end,
 ticket=null,report=result,finished=now() where contact=j.contact;
 return '{"saved":true}';
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function sales_private.prepare_contacts(), public.sales_prepare_site(uuid,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_prepare_site(uuid,jsonb) to service_role;

-- One fixed intake destination. Callers cannot choose an owner, organization, stage or task.
create table sales_private.website_inquiries(
 request uuid primary key, created_at timestamptz not null default now(), address text not null,
 payload jsonb not null, contact uuid references public.sales_records(id), resolved_at timestamptz, resolved_by uuid);
alter table sales_private.website_inquiries enable row level security;
revoke all on sales_private.website_inquiries from public,anon,authenticated,anka_sales_only,anka_design_only;
create function public.sphere_inquiry(request_id uuid, inquiry jsonb) returns void language plpgsql security definer set search_path='' as $$
declare o constant uuid='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'; recipient uuid; addr text=lower(trim(inquiry->>'email')); person text=trim(inquiry->>'name'); body text=trim(inquiry->>'message'); c uuid; d jsonb;
begin
 if coalesce(inquiry->>'fax','')<>'' then return;end if;
 if request_id is null or octet_length(inquiry::text)>10000 or length(coalesce(person,'')) not between 2 and 120 or length(coalesce(body,'')) not between 10 and 2000 or length(addr)>254 or coalesce(addr,'') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Check name, email and inquiry';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||'sales-b2b-intake',0));
 if exists(select from sales_private.website_inquiries where request=request_id) then return;end if;
 if (select count(*) from sales_private.website_inquiries where created_at>now()-interval '1 hour')>=40 then raise exception 'Please try again later';end if;
 if (select count(*) from sales_private.website_inquiries where created_at>now()-interval '1 hour' and address=addr)>=3 then return;end if;
 select user_id into strict recipient from public.organization_memberships where organization_id=o and role='system_owner' and status='active' limit 1;
 d=jsonb_build_object('source','Anka Sphere inquiry','email',addr,'campaign',left(trim(inquiry->>'utm_campaign'),120),'referral',left(trim(inquiry->>'utm_source'),120),'medium',left(trim(inquiry->>'utm_medium'),120),'company_name',left(trim(inquiry->>'company'),160),'notes',body);
 if not exists(select from public.sales_records r where r.organization_id=o and r.kind='contact' and (lower(trim(r.details->>'email'))=addr or sales_private.sales_keys(r.details) && sales_private.sales_keys(d)))
 and not exists(select from sales_private.prospects p where p.org_id=o and p.match_keys && sales_private.prospect_keys(d)) and not sales_private.sales_stopped(o,null,d,'email') then
 insert into public.sales_records(organization_id,kind,name,owner_id,details) values(o,'contact',person,recipient,d) returning id into c;
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(c,recipient,'Review inbound inquiry',now()+interval '1 hour','task');
 end if;
 insert into sales_private.website_inquiries(request,address,payload,contact) values(request_id,addr,d||jsonb_build_object('name',person),c);
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 values(o,recipient,'review_required','New Anka Sphere inquiry',case when c is null then 'Check existing contact and restrictions' else 'Review intake' end,'sales_inquiry',request_id,coalesce('/sphere/sales?record='||c,'/sphere/sales'));
end $$;
revoke all on function public.sphere_inquiry(uuid,jsonb) from public;
grant execute on function public.sphere_inquiry(uuid,jsonb) to anon,authenticated,anka_sales_only;
create function public.sales_inquiries(org uuid, reviewed uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if org is distinct from '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'::uuid or coalesce(public.sales_role(org),'') not in ('manager','admin') then raise insufficient_privilege;end if;
 if reviewed is not null then
 update sales_private.website_inquiries set resolved_at=now(),resolved_by=auth.uid() where request=reviewed and resolved_at is null;
 update public.notifications set archived_at=now() where entity_type='sales_inquiry' and entity_id=reviewed;
 end if;
 return coalesce((select jsonb_agg(q) from (select request,contact,payload,created_at from sales_private.website_inquiries where resolved_at is null order by created_at limit 100) q),'[]');
end $$;
revoke all on function public.sales_inquiries(uuid,uuid) from public,anon;
grant execute on function public.sales_inquiries(uuid,uuid) to authenticated,anka_sales_only;
-- Never guess ownership of receipts. A retry uses the original event and a verified attempt binding.
create table sales_private.receipt_review(org uuid,sid text,actor uuid not null,evidence text not null,reviewed_at timestamptz not null default now(),resolution text not null,primary key(org,sid));
alter table sales_private.receipt_review enable row level security;
revoke all on sales_private.receipt_review from public,anon,authenticated,anka_sales_only;
create function public.sales_review_receipt(org uuid,sid text,reason text,replay boolean) returns void language plpgsql security definer set search_path='' as $$
declare r public.sales_callhippo_receipts; digest text; disposition text='held';
begin
 if coalesce(public.sales_role(org),'') not in ('admin','manager') or length(coalesce(trim(reason),'')) not between 5 and 1000 then raise exception 'Manager and review evidence required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':callhippo-sid:'||sid,0));
 select * into strict r from public.sales_callhippo_receipts x where x.organization_id=org and x.call_sid=sid and activity_id is null for update;
 if replay then
 if r.processing_version<>1 or r.pending_event->>'callSid' is distinct from sid or not exists(select from sales_private.callhippo_attempts a where a.organization_id=org and a.call_sid=sid)
 then raise exception 'A verified provider binding is required';end if;
 select token_hash into strict digest from public.sales_callhippo_connections where organization_id=org;
 perform public.sales_receive_callhippo(digest,r.pending_event);
 if not exists(select from public.sales_callhippo_receipts x where x.organization_id=org and x.call_sid=sid and x.activity_id is not null) then raise exception 'Evidence still conflicts. Keep the event unassigned.';end if;
 disposition='replayed';
 end if;
 insert into sales_private.receipt_review values(org,sid,auth.uid(),trim(reason),now(),disposition)
 on conflict on constraint receipt_review_pkey do update set actor=excluded.actor,evidence=excluded.evidence,reviewed_at=now(),resolution=excluded.resolution;
end $$;
revoke all on function public.sales_review_receipt(uuid,text,text,boolean) from public,anon;
grant execute on function public.sales_review_receipt(uuid,text,text,boolean) to authenticated,anka_sales_only;
CREATE OR REPLACE FUNCTION public.sales_generation_configure(org uuid, agent uuid, policy jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare capacity int=coalesce((policy->>'normal_limit')::int,50); selected_batch uuid; region text=upper(trim(policy->>'state')); days int[];
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 if not exists(select from sales_private.contact_agents(org) a where a.id=agent) then raise exception 'Choose an active agent'; end if;
 if coalesce(trim(policy->>'city'),'') !~ '^[[:alnum:]][[:alnum:] .’''-]{0,79}$' then raise exception 'Choose a valid dialing city';end if;
 if region is null or region<>all(string_to_array('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY',' ')) then raise exception 'Choose a US state'; end if;
 if not exists(select from pg_catalog.pg_timezone_names where name=policy->>'timezone') then raise exception 'Unknown time zone'; end if;
 select array_agg(distinct v::int) into days from jsonb_array_elements_text(policy->'weekdays') v;
 if days is null or not days <@ array[1,2,3,4,5,6,7] then raise exception 'Choose working days';end if;
 selected_batch=nullif(policy->>'batch_id','')::uuid;
 if selected_batch is not null and not exists(select from sales_private.prospects where org_id=org and prospects.batch=selected_batch)
   and not exists(select from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=agent and p.batch_id=selected_batch)
   then raise exception 'Unknown source batch';end if;
 insert into sales_private.acquisition_policies(org_id,agent_id,batch_id,sector,city,timezone,weekdays,normal_limit,interest_threshold,reduced_limit,enabled,changed_by,generation_state,generation_enabled)
 values(org,agent,coalesce(selected_batch,gen_random_uuid()),policy->>'sector',trim(policy->>'city'),policy->>'timezone',days,capacity,
 (policy->>'interest_threshold')::int,least(capacity,(policy->>'reduced_limit')::int),(policy->>'enabled')::boolean,auth.uid(),region,(policy->>'generation_enabled')::boolean)
 on conflict(org_id,agent_id) do update set batch_id=excluded.batch_id,sector=excluded.sector,city=excluded.city,timezone=excluded.timezone,weekdays=excluded.weekdays,
 normal_limit=excluded.normal_limit,interest_threshold=excluded.interest_threshold,reduced_limit=excluded.reduced_limit,enabled=excluded.enabled,changed_by=auth.uid(),changed_at=now(),
 generation_state=excluded.generation_state,generation_enabled=excluded.generation_enabled;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_work_board(org uuid, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); access_name text=public.sales_role(org); manager boolean=access_name in ('admin','manager'); result jsonb;
begin
 if actor is null or coalesce(access_name,'') not in ('rep','manager','admin') then raise exception 'Sales access required';end if;
 with numbers as materialized (
 select sales_private.call_number(details->>'phone') num,count(*) n from public.sales_records where organization_id=org and kind='contact' and not archived group by 1
 ), blocked as materialized (
 select sales_private.sales_keys(details) k from public.sales_records where organization_id=org and kind='contact' and sales_private.prospect_blocked(details-'unsubscribed')
 union all select match_keys from sales_private.prospects where org_id=org and (state='blocked' or sales_private.prospect_blocked(person-'unsubscribed'))
 ), rows as (
 select r.id,r.name,r.owner_id,r.details,r.updated_at,
 (select jsonb_build_object('state',p.state,'site',p.source,'checked',p.finished,'pitch',p.report->'pitch','reason',p.report->>'reason','owner',p.report->'owner','matched',coalesce(jsonb_array_length(p.report->'pages'),0)>0)
 from sales_private.preparation p where p.contact=r.id) preparation,
 (select jsonb_agg(jsonb_build_object('id',a.id,'summary',a.summary,'time',a.occurred_at)) from public.sales_activities a
 where a.record_id=r.id and a.author_id=actor and a.kind='Call' and a.details->>'source'='CallHippo' and not (a.details?'rep_outcome') and a.occurred_at>now()-interval '24 hours') provider_calls,
 (select jsonb_agg(z) from (select a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 3) z) history,
 case when sales_private.sales_stopped(org,r.id,r.details,'phone') or exists(select from blocked where k && sales_private.sales_keys(r.details)) then 'Phone restricted'
 when sales_private.sales_declined(r.id) then 'Declined'
 when n.num is null then 'Check number' when n.n>1 then 'Shared number' end blocker,
 sales_private.sales_declined(r.id) declined,sales_private.sales_stopped(org,r.id,r.details,'email') email_stop,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id order by occurred_at desc limit 1) last_touch,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id and a.kind='Email' and a.details->>'direction'='in' and not exists(select from public.sales_activities b where b.record_id=r.id and b.kind='Email' and b.occurred_at>a.occurred_at) order by occurred_at desc limit 1) reply,
 coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,
 'category',case when t.work_type='task' then sales_private.sales_category(sales_private.business_outcome(a.details)) else t.work_type end) order by t.due_at)
 from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id where t.record_id=r.id and t.completed_at is null),'[]') tasks,
 coalesce((select jsonb_agg(to_jsonb(m) order by m.starts desc) from sales_private.sales_meetings m where m.contact=r.id),'[]') meetings
 from public.sales_records r left join numbers n on n.num=sales_private.call_number(r.details->>'phone')
 where r.organization_id=org and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target))
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(rows)),'[]')) into result from rows;
 if target is not null then return result;end if;
 return result||jsonb_build_object(
 'alerts',(select jsonb_agg(z) from (select n.id,n.title,n.body,n.action_url,n.created_at from public.notifications n where n.organization_id=org and n.user_id=actor and n.archived_at is null and n.read_at is null and n.entity_type in ('sales_task','sales_late','sales_due','sales_meeting','sales_acceptance','sales_inquiry','sales_kickoff') and (manager or exists(select from public.sales_records r where r.id::text=split_part(n.action_url,'record=',2) and r.owner_id=actor and not r.archived and r.organization_id=org)) order by n.created_at desc limit 50) z),
 'funnel',case when manager then (select jsonb_agg(z) from (select coalesce(nullif(trim(r.details->>'source'),''),r.details->>'acquisition_source','Unspecified') source,
 count(*) contacts,count(*) filter(where r.owner_id is not null) assigned,count(*) filter(where exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready')) prepared,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and sales_private.business_outcome(a.details)='Interested')) interested,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing'))) attempted,
 count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing') and a.details->>'outcome'='completed' and (a.details->>'duration_seconds')~'^[1-9][0-9]*$')) connected,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.accepted_at is not null)) accepted,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.invite='confirmed' and nullif(m.link,'') is not null and m.state<>'cancelled')) confirmed,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.state='held')) held,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.deal is not null)) qualified,
 count(*) filter(where exists(select from sales_private.sales_meetings m join public.sales_records d on d.id=m.deal join public.sales_stages s on s.id=d.stage_id where m.contact=r.id and s.outcome='won' and not d.archived)) won,
 count(*) filter(where exists(select from sales_private.sales_meetings m join sales_private.delivery_intake i on i.deal=m.deal where m.contact=r.id and i.accepted_at is not null)) delivery
 from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived group by 1) z) end,
 'closers',(select jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(trim(p.full_name),''),u.email))) from auth.users u left join public.profiles p on p.id=u.id
 where u.id in (select user_id from sales_private.invitations where organization_id=org union select user_id from public.organization_memberships where organization_id=org)
 and sales_private.callhippo_role(org,u.id) in ('manager','admin')),
 'agents',case when manager then (select jsonb_agg(to_jsonb(a)||jsonb_build_object('mapped',exists(select from sales_private.callhippo_agents ca where ca.organization_id=org and ca.user_id=a.id))) from sales_private.contact_agents(org) a) end,
 'exceptions',case when manager then (select jsonb_agg(z) from (select x.call_sid,x.received_at,x.outcome,x.pending_event->>'callType' direction,x.pending_event->>'status' status,
 v.evidence, x.processing_version=1 and x.pending_event is not null and exists(select from sales_private.callhippo_attempts ca where ca.organization_id=sales_work_board.org and ca.call_sid=x.call_sid) bound
 from public.sales_callhippo_receipts x left join sales_private.receipt_review v on v.org=x.organization_id and v.sid=x.call_sid where x.organization_id=sales_work_board.org and x.activity_id is null order by v.reviewed_at nulls first,x.received_at desc limit 100) z) end,
 'calls',case when manager then (select jsonb_agg(to_jsonb(s)) from (select outcome, count(*) total,max(received_at) latest,
 count(*) filter(where processing_version=1 and pending_event->>'email' is null) missing_email,
 count(*) filter(where received_at<now()-interval '1 hour') aged from public.sales_callhippo_receipts where organization_id=org and activity_id is null group by outcome) s) end,
 'stock',case when manager then (select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from sales_private.prospects where org_id=org group by state) s) end,
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'stage',s.name,'state',s.outcome,'owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'accepted',exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null),'handed',exists(select from public.sales_handoffs h where h.deal_id=d.id))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=org and d.kind='deal' and not d.archived) end);
end $function$
;
create function public.sales_read_notice(notice uuid) returns void language sql security definer set search_path='' as $$
 update public.notifications set read=true,read_at=now() where id=notice and user_id=auth.uid() and entity_type like 'sales\_%' and public.sales_role(organization_id) in ('rep','manager','admin')
$$;
revoke all on function public.sales_read_notice(uuid) from public,anon;
grant execute on function public.sales_read_notice(uuid) to authenticated,anka_sales_only;

select cron.schedule('sales-reliable-commitments','* * * * *','select sales_private.sales_tick()');
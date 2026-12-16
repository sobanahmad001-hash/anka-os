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
 if entry_id is null or outcome is null or outcome not in ('Interested','Nurture','Connected','No answer','Left voicemail','Busy','Wrong number','Gatekeeper','Meeting requested','Do not call','Not interested','Callback requested','Appointment booked') or length(clean_notes)>6000 then raise exception 'Choose an outcome and keep notes within 6000 characters';end if;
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
 if outcome in ('Do not call','Wrong number') then
  if followup_due is not null then raise exception 'Remove the retry before saving';end if;
  if outcome='Do not call' then
   if clean_notes='' then raise exception 'Add evidence of the request';end if;
   insert into sales_private.sales_stops values(target,rec.organization_id,'phone',sales_private.sales_keys(rec.details),actor,now()) on conflict do nothing;
   update public.sales_records set details=details||'{"phone_stop":true}'::jsonb where id=target;
  else
   update public.sales_records set details=details||jsonb_build_object('wrong_number_reported',sales_private.call_number(rec.details->>'phone')) where id=target;
  end if;
 end if;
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
end $function$;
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
 if outcome in ('Do not call','Wrong number','Gatekeeper','Meeting requested') and kind<>'Call' then raise exception 'Use a call outcome';end if;
 if outcome='Meeting requested' then raise exception 'Use the meeting request form';end if;
 if outcome in ('Do not call','Wrong number') then
  if due is not null or next_label is not null then raise exception 'Remove the retry before saving';end if;
  if outcome='Do not call' then
   if note is null then raise exception 'Add evidence of the request';end if;
   insert into sales_private.sales_stops values(target,r.organization_id,'phone',sales_private.sales_keys(r.details),actor,now()) on conflict do nothing;
   update public.sales_records set details=details||'{"phone_stop":true}'::jsonb where id=target;
  else
   update public.sales_records set details=details||jsonb_build_object('wrong_number_reported',sales_private.call_number(r.details->>'phone')) where id=target;
  end if;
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
 if p->>'call_result'='Meeting requested' then
  if nullif(p->>'provider','') is not null then
   perform public.sales_save_call_outcome(request_id,target,'Meeting requested',coalesce(note,''),null,(p->>'provider')::uuid);
  else
   insert into public.sales_activities(record_id,author_id,kind,occurred_at,summary,details)
    values(target,actor,'Call',clock_timestamp(),concat_ws(' · ','Meeting requested',note),jsonb_build_object('outcome','Meeting requested','direction',p->>'direction','meeting_request',request_id));
  end if;
 end if;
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
end $function$;

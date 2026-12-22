-- Preserve the existing work command, retry and calendar contracts.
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
 scope_id uuid; rights text[]; stage uuid;
 ch text=p->>'channel'; newdeal uuid; dest uuid; zone_name text=p->>'zone';
begin
 if auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 if actor is null or request_id is null or octet_length(p::text)>32000 then raise exception 'Invalid request';end if;
 select * into strict r from public.sales_records where id=target and sales_records.kind='contact' and not archived for update;
 access_name=public.sales_role(r.organization_id);
 if sales_private.callhippo_role(r.organization_id,actor) is distinct from access_name then raise insufficient_privilege; end if;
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
 elsif op='request_handoff' then
 select * into strict m from sales_private.sales_meetings where id=(p->>'meeting')::uuid and contact=target and org=r.organization_id for update;
 if m.revision is distinct from (p->>'revision')::int or m.handoff_requested_at is not null or note is null
   or actor is distinct from m.closer or not ('handoff'=any(sales_private.business_rights(m.org,m.business_pipeline,actor)))
   or not exists(select from public.sales_records d join public.sales_stages s on d.stage_id=s.id
      where d.id=m.deal and d.owner_id=actor and d.organization_id=m.org and not d.archived
      and s.pipeline_id=m.business_pipeline and s.outcome='won')
 then raise insufficient_privilege; end if;
 update sales_private.sales_meetings set handoff_requested_at=now(),revision=revision+1 where id=m.id;
 msg='Delivery handoff requested'; meta=jsonb_build_object('meeting',m.id,'deal_id',m.deal,'event','request_handoff');
 elsif op='decision' then
 select * into strict m from sales_private.sales_meetings where id=(p->>'meeting')::uuid and contact=target and deal is not null for update;
 if actor<>m.closer or m.revision is distinct from (p->>'revision')::int or note is null then raise exception 'Closer, current revision and decision note required';end if;
 if not manager then
  rights=sales_private.business_rights(r.organization_id,m.business_pipeline,actor);
  if not ('discovery'=any(rights)) or not ('pricing'=any(rights)) or not (
    (case p->>'decision' when 'proposal' then 'proposal' when 'negotiation' then 'negotiation'
        when 'nurture' then 'discovery' else 'close' end)=any(rights)
  ) then raise insufficient_privilege; end if;
 end if;
 perform 1 from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.id=m.deal and d.owner_id=actor and d.organization_id=r.organization_id and not d.archived and s.outcome='open' and (m.business_pipeline is null or s.pipeline_id=m.business_pipeline) for update of d;
 if not found then raise exception 'Choose your open deal';end if;
 if coalesce(p->>'decision','') not in ('proposal','negotiation','nurture','lost','won') then raise exception 'Select decision';end if;
 if p->>'decision' in ('proposal','negotiation','nurture') and due is null then raise exception 'Set next action date';end if;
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
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(m.deal,actor,case when p->>'decision'='proposal' then 'Follow up on proposal' when p->>'decision'='negotiation' then 'Follow up on negotiation' else 'Review nurture' end,due,'proposal');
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
 if kind in ('LinkedIn','WhatsApp') then
  if note is null or coalesce(p->>'direction','') not in ('incoming','outgoing')
    or nullif(p->>'provider','') is not null then raise exception 'Record direction and a summary of the external message';end if;
  note=kind||' · '||note;
  kind='Note';
 end if;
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
 meta=jsonb_strip_nulls(jsonb_build_object('outcome',outcome,'task_closed',t.id,'direction',case when kind='Call' or p->>'kind' in ('LinkedIn','WhatsApp') then p->>'direction' end,
 'manual_channel',case when op='log' and p->>'kind' in ('LinkedIn','WhatsApp') then p->>'kind' end));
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
 scope_id=m.business_pipeline;
 if not manager and op in ('accept','held','missed','qualify') then
  rights=sales_private.business_rights(r.organization_id,scope_id,actor);
  if not ('discovery'=any(rights)) or (op='qualify' and not ('pricing'=any(rights))) then raise insufficient_privilege; end if;
 end if;
 if op in ('accept','held','missed','qualify') and m.closer<>actor then raise exception 'Only the named closer can record this result';end if;
 if op in ('move','cancel') and not (manager or actor=m.booked_by) then raise exception 'Booking agent or manager required';end if;
 if op<>'qualify' and m.state not in ('pending','accepted') then raise exception 'Meeting already resolved';end if;
 end if;
 kind='Meeting';
 if op in ('book','move') then
 if op='book' then scope_id=nullif(p->>'pipeline','')::uuid;end if;
 if scope_id is not null and not exists(select from public.sales_pipelines where id=scope_id and organization_id=r.organization_id)
 then raise insufficient_privilege;end if;
 if p->>'invite'='confirmed' and nullif(trim(p->>'link'),'') is null then raise exception 'Add the confirmed calendar or meeting URL';end if;
 if sales_private.sales_stopped(r.organization_id,target,r.details,'phone') and sales_private.sales_stopped(r.organization_id,target,r.details,'email') or sales_private.sales_declined(target) then raise exception 'Contact restricted';end if;
 if not exists(select from pg_catalog.pg_timezone_names where name=zone_name) or not (
  coalesce(sales_private.callhippo_role(r.organization_id,who),'') in ('manager','admin')
  or (who is not distinct from actor and actor=r.owner_id and not manager
      and 'discovery'=any(sales_private.business_rights(r.organization_id,scope_id,actor))))
 or coalesce(p->>'invite','') not in ('pending','sent','confirmed') or (coalesce(p->>'link','')<>'' and p->>'link' !~ '^https://[^[:space:]]+$')
 or coalesce(trim(p->>'problem'),'')='' or coalesce(trim(p->>'answer'),'')='' or coalesce(trim(p->>'step'),'')='' then raise exception 'Check closer, time zone, link and discovery brief';end if;
 if op='book' then
 if p->>'call_result'='Meeting requested' then
  if nullif(p->>'provider','') is not null then
   perform public.sales_save_call_outcome(request_id,target,'Meeting requested',coalesce(note,''),null,(p->>'provider')::uuid);
  else
   insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
    values(gen_random_uuid(),target,actor,'Call',clock_timestamp(),concat_ws(' · ','Meeting requested',note),jsonb_build_object('outcome','Meeting requested','direction',p->>'direction','meeting_request',request_id));
  end if;
 end if;
 insert into sales_private.sales_meetings(id,org,contact,booked_by,closer,starts,ends,zone,link,invite,problem,answer,next_step,business_pipeline)
 values(request_id,r.organization_id,target,actor,who,due,(p->>'end')::timestamptz,zone_name,p->>'link',p->>'invite',p->>'problem',p->>'answer',p->>'step',scope_id) returning * into m;
 else
 update sales_private.sales_meetings set starts=due,ends=(p->>'end')::timestamptz,closer=who,zone=zone_name,link=p->>'link',invite=p->>'invite',
 problem=p->>'problem',answer=p->>'answer',next_step=p->>'step',state='pending',accepted_at=null,revision=revision+1 where id=m.id returning * into m;
 end if;
 msg='Awaiting closer · '||m.starts::text;
 elsif op='qualify' then
 if m.state<>'held' or m.deal is not null or note is null or due is null then raise exception 'Held discovery, decision date and scope required';end if;
 if nullif(p->>'deal','') is not null then
 select id into strict newdeal from public.sales_records where id=(p->>'deal')::uuid and organization_id=r.organization_id and sales_records.kind='deal' and not archived and owner_id=actor and (scope_id is null or exists(
   select from public.sales_stages s where s.id=sales_records.stage_id and s.pipeline_id=scope_id and s.outcome='open'
 )) for update;
 else
 if coalesce(p->>'currency','') !~ '^[A-Z]{3}$' or coalesce(p->>'amount','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Check value and currency';end if;
 if scope_id is not null then
  select s.id into stage from public.sales_stages s where s.pipeline_id=scope_id and s.outcome='open' and not s.retired order by s.position,s.id limit 1;
  if stage is null then raise exception 'Configure an open stage for this business'; end if;
 end if;
 insert into public.sales_records(organization_id,kind,name,owner_id,stage_id,details) values(r.organization_id,'deal',left(r.name||' · Discovery',300),actor,stage,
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
 values(request_id,target,actor,kind,clock_timestamp(),case when m.business_pipeline is not null and op in ('decision','request_handoff','qualify','held','missed','confirm')
 then 'Business activity recorded' else concat_ws(' · ',msg,note) end,meta);
 if due is not null and op in ('complete','log','missed') then
 insert into public.sales_tasks(record_id,assignee_id,activity_id,title,due_at,work_type) values(target,dest,request_id,case when op='missed' then 'Recover missed meeting' else coalesce(next_label,'Follow up') end,due,case when op='missed' then 'task' else category end);
 end if;
 return request_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_work_board(org uuid, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); access_name text=public.sales_role($1); manager boolean=access_name in ('admin','manager'); result jsonb;
begin
 if actor is null or coalesce(access_name,'') not in ('rep','manager','admin') then raise exception 'Sales access required';end if;
 with numbers as materialized (
 select sales_private.call_number(details->>'phone') num,count(*) n from public.sales_records where organization_id=$1 and kind='contact' and not archived group by 1
 ), blocked as materialized (
 select sales_private.sales_keys(details) k from public.sales_records where organization_id=$1 and kind='contact' and sales_private.prospect_blocked(details-'unsubscribed')
 union all select match_keys from sales_private.prospects where org_id=$1 and (state='blocked' or sales_private.prospect_blocked(person-'unsubscribed'))
 ), checked as materialized (
 select r.*,sales_private.sales_declined(r.id) is_declined,sales_private.sales_keys(r.details) contact_keys from public.sales_records r where r.organization_id=$1 and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target)
 ), rows as (
 select r.id,r.name,r.owner_id,r.details,r.updated_at,
 (select jsonb_build_object('state',i.state,'report',i.report,'ai_state',i.ai_state,'hunter',i.hunter_result,'checked',i.finished)
 from sales_private.intel i where i.org=$1 and (i.subject=r.id or i.subject in (select pr.id from sales_private.prospects pr where pr.org_id=r.organization_id and pr.contact_id=r.id)) and i.fingerprint=sales_private.intel_key(r.details) order by i.pool,i.finished desc limit 1) intel,
 (select jsonb_build_object('state',p.state,'site',p.source,'checked',p.finished,'pitch',p.report->'pitch','reason',p.report->>'reason','owner',p.report->'owner','matched',coalesce(jsonb_array_length(p.report->'pages'),0)>0)
 from sales_private.preparation p where p.contact=r.id) preparation,
 (select jsonb_agg(jsonb_build_object('id',a.id,'summary',a.summary,'time',a.occurred_at)) from public.sales_activities a
 where a.record_id=r.id and a.author_id=actor and a.kind='Call' and a.details->>'source' in ('CallHippo','Telnyx') and not (a.details?'rep_outcome') and a.occurred_at>now()-interval '24 hours') provider_calls,
 (select jsonb_agg(z) from (select a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 3) z) history,
 case when sales_private.sales_stopped($1,r.id,r.details,'phone') or exists(select from blocked where k && r.contact_keys) then 'Phone restricted'
 when r.is_declined then 'Declined'
 when sales_private.call_number(r.details->>'phone')=r.details->>'wrong_number_reported' then 'Wrong number'
 when n.num is null then 'Check number' when n.n>1 then 'Shared number' end blocker,
 r.is_declined declined,sales_private.sales_stopped($1,r.id,r.details,'email') email_stop,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id order by occurred_at desc limit 1) last_touch,
 w.at reply,w.channel reply_channel,
 coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,
 'category',case when t.work_type='task' then sales_private.sales_category(sales_private.business_outcome(a.details)) else t.work_type end) order by t.due_at)
 from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id where t.record_id=r.id and t.completed_at is null),'[]') tasks,
 coalesce((select jsonb_agg(to_jsonb(m) order by m.starts desc) from sales_private.sales_meetings m where m.contact=r.id and m.org=r.organization_id
 and (m.business_pipeline is null or (manager and sales_private.pipeline_manager($1,m.business_pipeline,actor))
   or (not manager and actor in (m.booked_by,m.closer) and sales_private.pipeline_assigned($1,m.business_pipeline,r.id,actor)))),'[]') meetings
 from checked r left join lateral sales_private.waiting_reply(r.id) w on true left join numbers n on n.num=sales_private.call_number(r.details->>'phone')
 where r.organization_id=$1 and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target))
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(rows)),'[]')) into result from rows;
 if target is not null then return result;end if;
 return result||jsonb_build_object(
 'businesses',(select coalesce(jsonb_agg(jsonb_build_object('id',bp.id,'name',bp.name,
    'rights',sales_private.business_rights($1,bp.id,actor),
    'services',coalesce(cat.services,'{}'),'revision',coalesce(cat.revision,0),
    'closers',(select coalesce(jsonb_agg(person),'[]') from (
      select user_id person from sales_private.invitations where organization_id=$1
      union select user_id from public.organization_memberships where organization_id=$1
    ) candidates where sales_private.pipeline_manager($1,bp.id,person))) order by bp.name,bp.id),'[]'::jsonb)
    from public.sales_pipelines bp left join sales_private.service_catalog cat on cat.pipeline=bp.id and cat.org=$1
    where bp.organization_id=$1 and (not manager or sales_private.pipeline_manager($1,bp.id,actor))),
 'my_deals',case when not manager then (select jsonb_agg(jsonb_build_object('id',d.id,'owner',d.owner_id,'state',s.outcome))
    from public.sales_records d join public.sales_stages s on s.id=d.stage_id
    where d.organization_id=$1 and d.kind='deal' and not d.archived and d.owner_id=actor
    and 'discovery'=any(sales_private.business_rights($1,s.pipeline_id,actor))) end,
 'review_access',case when manager then (access_name='manager' or public.has_organization_role($1,array['system_owner'])) else false end,
 'activity_totals',case when manager then (select jsonb_agg(s) from (
 select a.author_id id, count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')) dialed,
 count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')
  and a.details->>'source' in ('CallHippo','Telnyx') and a.details->>'outcome'='completed' and a.details->>'duration_seconds' ~ '^[1-9][0-9]*$') connected,
 count(distinct a.record_id) filter(where sales_private.business_outcome(a.details)='Interested') interested
 from public.sales_activities a join public.sales_records r on a.record_id=r.id and r.organization_id=$1
 where r.kind='contact' and not r.archived group by a.author_id) s) end,
 'intelligence',case when manager then (select jsonb_build_object(
  'total',count(*),'pending',count(*) filter(where i.state in ('queued','sent','running')),
  'missing',count(*) filter(where i.state='missing'),'blocked',count(*) filter(where i.state='blocked'),
  'matched',count(i.report->>'site'),'ready',count(*) filter(where i.state='ready'),
  'failed',count(*) filter(where i.state='failed'),'review',count(*) filter(where i.state='review'),
  'ai',count(i.report#>>'{pitch,ai,opener}'),'ai_micro',coalesce(sum(coalesce(a.actual,a.reserved)),0),
  'ai_unsettled',count(*) filter(where a.id is not null and a.actual is null),
  'hunter',sum(i.hunter_half)*0.5,'verified',count(*) filter(where i.hunter_result='valid' or i.report#>>'{companyEmail,verified}'='true' or i.report#>>'{ownerEmail,verified}'='true'),
  'ai_limit',b.max_micro,'hunter_limit',b.max_half*0.5,'created',b.created,
  'recordings',(select count(*) from public.sales_call_recordings cr join public.sales_activities ca on ca.id=cr.activity_id join public.sales_records rr on rr.id=ca.record_id where rr.organization_id=$1),
  'recaps',(select count(*) from public.sales_call_recordings cr join public.sales_activities ca on ca.id=cr.activity_id join public.sales_records rr on rr.id=ca.record_id where rr.organization_id=$1 and cr.analysis is not null))
  from sales_private.intel_batch b join sales_private.intel i on i.budget=b.id left join public.sales_research_runs a on a.id=i.ai_run
  where b.org=$1 group by b.id order by b.created desc limit 1) end,
 'reply_metrics',case when manager then (select jsonb_build_object('replied',count(*),
    'average_minutes',round(avg(extract(epoch from (response.received-first_mail.occurred_at))/60)))
    from sales_private.agent_mail first_mail join sales_private.agent_mailboxes box on box.id=first_mail.mailbox_id and box.org_id=$1
    join lateral (select min(sent.occurred_at) received from sales_private.agent_mail sent where sent.mailbox_id=first_mail.mailbox_id
     and sent.parent_id=first_mail.id and sent.contact_id=first_mail.contact_id and sent.direction='out' and sent.state='accepted') response
     on response.received>=first_mail.occurred_at
    where first_mail.direction='in' and first_mail.state='received') end,
 'alerts',(select jsonb_agg(z) from (select n.id,n.title,n.body,n.action_url,n.created_at from public.notifications n where n.organization_id=$1 and n.user_id=actor and n.archived_at is null and n.read_at is null and n.entity_type in ('sales_task','sales_late','sales_due','sales_meeting','sales_acceptance','sales_inquiry','sales_kickoff') and (manager or exists(select from public.sales_records r where r.id::text=split_part(n.action_url,'record=',2) and r.owner_id=actor and not r.archived and r.organization_id=$1)) order by n.created_at desc limit 50) z),
 'funnel',case when manager then (select jsonb_agg(z) from (select coalesce(nullif(trim(r.details->>'source'),''),r.details->>'acquisition_source','Unspecified') source,
 count(*) contacts,count(*) filter(where r.owner_id is not null) assigned,count(*) filter(where exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready') or exists(select from sales_private.intel i where i.org=r.organization_id and i.state='ready' and i.fingerprint=sales_private.intel_key(r.details) and (i.subject=r.id or i.subject in(select pr.id from sales_private.prospects pr where pr.contact_id=r.id)))) prepared,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and sales_private.business_outcome(a.details)='Interested')) interested,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing'))) attempted,
 count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing') and a.details->>'source' in ('CallHippo','Telnyx') and a.details->>'outcome'='completed' and (a.details->>'duration_seconds')~'^[1-9][0-9]*$')) connected,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.accepted_at is not null)) accepted,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.invite='confirmed' and nullif(m.link,'') is not null and m.state<>'cancelled')) confirmed,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.state='held')) held,
 count(*) filter(where exists(select from sales_private.sales_meetings m where m.contact=r.id and m.deal is not null)) qualified,
 count(*) filter(where exists(select from sales_private.sales_meetings m join public.sales_records d on d.id=m.deal join public.sales_stages s on s.id=d.stage_id where m.contact=r.id and s.outcome='won' and not d.archived)) won,
 count(*) filter(where exists(select from sales_private.sales_meetings m join sales_private.delivery_intake i on i.deal=m.deal where m.contact=r.id and i.accepted_at is not null)) delivery
 from public.sales_records r where r.organization_id=$1 and r.kind='contact' and not r.archived group by 1) z) end,
 'closers',(select jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(trim(p.full_name),''),u.email))) from auth.users u left join public.profiles p on p.id=u.id
 where u.id in (select user_id from sales_private.invitations where organization_id=$1 union select user_id from public.organization_memberships where organization_id=$1)
 and sales_private.callhippo_role($1,u.id) in ('manager','admin')),
 'agents',case when manager then (select jsonb_agg(to_jsonb(a)||jsonb_build_object('territory',(select concat_ws(' · ',p.sector,p.city) from sales_private.acquisition_policies p where p.org_id=$1 and p.agent_id=a.id and p.enabled),'mapped',exists(select from sales_private.callhippo_agents ca where ca.organization_id=$1 and ca.user_id=a.id))) from sales_private.contact_agents($1) a) end,
 'exceptions',case when manager then (select jsonb_agg(z) from (select x.call_sid,x.received_at,x.outcome,x.pending_event->>'callType' direction,x.pending_event->>'status' status,
 v.evidence, x.processing_version=1 and x.pending_event is not null and exists(select from sales_private.callhippo_attempts ca where ca.organization_id=sales_work_board.org and ca.call_sid=x.call_sid) bound
 from public.sales_callhippo_receipts x left join sales_private.receipt_review v on v.org=x.organization_id and v.sid=x.call_sid where x.organization_id=sales_work_board.org and x.activity_id is null order by v.reviewed_at nulls first,x.received_at desc limit 100) z) end,
 'calls',case when manager then (select jsonb_agg(to_jsonb(s)) from (select outcome, count(*) total,max(received_at) latest,
 count(*) filter(where processing_version=1 and pending_event->>'email' is null) missing_email,
 count(*) filter(where received_at<now()-interval '1 hour') aged from public.sales_callhippo_receipts where organization_id=$1 and activity_id is null group by outcome) s) end,
 'stock',case when manager then (select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from sales_private.prospects where org_id=$1 group by state) s) end,
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'pipeline',s.pipeline_id,'qualified',exists(select from sales_private.sales_meetings mq where mq.deal=d.id and mq.state='held'
   and mq.org=$1 and (mq.business_pipeline is null or mq.business_pipeline=s.pipeline_id)),'review_requested',exists(select from sales_private.sales_meetings hm where hm.deal=d.id and hm.handoff_requested_at is not null),'name',d.name,'stage',s.name,'state',s.outcome,'amount',d.details->>'amount','currency',d.details->>'currency','origin',d.details->>'originating_rep','owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'accepted',exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null),'handed',exists(select from public.sales_handoffs h where h.deal_id=d.id))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=$1 and d.kind='deal' and not d.archived and sales_private.pipeline_manager($1,s.pipeline_id,actor)) end);
end $function$
;
revoke all on function public.sales_work_action(uuid,uuid,jsonb),public.sales_work_board(uuid,uuid) from public,anon;
grant execute on function public.sales_work_action(uuid,uuid,jsonb),public.sales_work_board(uuid,uuid) to authenticated,anka_sales_only;

-- CSV imports use a definer function, so enforce the same boundary as the record editor.
CREATE OR REPLACE FUNCTION public.sales_import_row(org uuid, record_kind text, file_key text, row_number integer, record_name text, fields jsonb, company uuid, contact uuid, allow_duplicate boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare saved uuid;actor uuid=auth.uid();permission text=public.sales_role(org);
begin
 if permission is null or permission not in ('admin','rep') then raise exception 'Sales write access required';end if;
 if record_kind='deal' and permission<>'admin' then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||actor::text||file_key||row_number::text,0));
 select i.record_id into saved from public.sales_import_rows i where i.organization_id=org and i.user_id=actor and i.file_key=sales_import_row.file_key and i.row_number=sales_import_row.row_number;
 if found then return jsonb_build_object('status','already imported');end if;
 if not coalesce(allow_duplicate,false) and exists(select from public.sales_records r where r.organization_id=org and r.kind=record_kind and lower(trim(r.name))=lower(trim(record_name)) and (permission='admin' or r.owner_id=actor or r.visibility='team')) then return jsonb_build_object('status','possible duplicate');end if;
 if company is not null and (record_kind not in ('contact','deal') or not exists(select from public.sales_records r where r.id=company and r.kind='company' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Company link unavailable';end if;
 if contact is not null and (record_kind<>'deal' or not exists(select from public.sales_records r where r.id=contact and r.kind='contact' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Contact link unavailable';end if;
 insert into public.sales_records(organization_id,kind,name,details,owner_id) values(org,record_kind,record_name,fields,case when record_kind='contact' and permission='admin' then null else actor end) returning id into saved;
 if company is not null then insert into public.sales_relations values(saved,company,'company');end if;
 if contact is not null then insert into public.sales_relations values(saved,contact,'contact');end if;
 insert into public.sales_import_rows values(org,actor,file_key,row_number,saved);
 return jsonb_build_object('status','imported');
end $function$
;
revoke all on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) from public,anon,anka_sales_only;
grant execute on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) to authenticated;

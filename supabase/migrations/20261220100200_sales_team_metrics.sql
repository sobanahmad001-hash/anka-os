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
 where a.record_id=r.id and a.author_id=actor and a.kind='Call' and a.details->>'source'='CallHippo' and not (a.details?'rep_outcome') and a.occurred_at>now()-interval '24 hours') provider_calls,
 (select jsonb_agg(z) from (select a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 3) z) history,
 case when sales_private.sales_stopped($1,r.id,r.details,'phone') or exists(select from blocked where k && r.contact_keys) then 'Phone restricted'
 when r.is_declined then 'Declined'
 when sales_private.call_number(r.details->>'phone')=r.details->>'wrong_number_reported' then 'Wrong number'
 when n.num is null then 'Check number' when n.n>1 then 'Shared number' end blocker,
 r.is_declined declined,sales_private.sales_stopped($1,r.id,r.details,'email') email_stop,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id order by occurred_at desc limit 1) last_touch,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id and a.kind='Email' and a.details->>'direction'='in' and not exists(select from public.sales_activities b where b.record_id=r.id and b.kind='Email' and b.occurred_at>a.occurred_at) order by occurred_at desc limit 1) reply,
 coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,
 'category',case when t.work_type='task' then sales_private.sales_category(sales_private.business_outcome(a.details)) else t.work_type end) order by t.due_at)
 from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id where t.record_id=r.id and t.completed_at is null),'[]') tasks,
 coalesce((select jsonb_agg(to_jsonb(m) order by m.starts desc) from sales_private.sales_meetings m where m.contact=r.id),'[]') meetings
 from checked r left join numbers n on n.num=sales_private.call_number(r.details->>'phone')
 where r.organization_id=$1 and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target))
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(rows)),'[]')) into result from rows;
 if target is not null then return result;end if;
 return result||jsonb_build_object(
 'review_access',case when manager then (access_name='manager' or public.has_organization_role($1,array['system_owner'])) else false end,
 'activity_totals',case when manager then (select jsonb_agg(s) from (
 select a.author_id id, count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')) dialed,
 count(*) filter(where a.kind='Call' and a.details->>'direction' in ('out','outgoing')
  and a.details->>'source'='CallHippo' and a.details->>'outcome'='completed' and a.details->>'duration_seconds' ~ '^[1-9][0-9]*$') connected,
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
 'alerts',(select jsonb_agg(z) from (select n.id,n.title,n.body,n.action_url,n.created_at from public.notifications n where n.organization_id=$1 and n.user_id=actor and n.archived_at is null and n.read_at is null and n.entity_type in ('sales_task','sales_late','sales_due','sales_meeting','sales_acceptance','sales_inquiry','sales_kickoff') and (manager or exists(select from public.sales_records r where r.id::text=split_part(n.action_url,'record=',2) and r.owner_id=actor and not r.archived and r.organization_id=$1)) order by n.created_at desc limit 50) z),
 'funnel',case when manager then (select jsonb_agg(z) from (select coalesce(nullif(trim(r.details->>'source'),''),r.details->>'acquisition_source','Unspecified') source,
 count(*) contacts,count(*) filter(where r.owner_id is not null) assigned,count(*) filter(where exists(select from sales_private.preparation p where p.contact=r.id and p.state='ready') or exists(select from sales_private.intel i where i.org=r.organization_id and i.state='ready' and i.fingerprint=sales_private.intel_key(r.details) and (i.subject=r.id or i.subject in(select pr.id from sales_private.prospects pr where pr.contact_id=r.id)))) prepared,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and sales_private.business_outcome(a.details)='Interested')) interested,count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing'))) attempted,
 count(*) filter(where exists(select from public.sales_activities a where a.record_id=r.id and a.kind='Call' and a.details->>'direction' in ('out','outgoing') and a.details->>'outcome'='completed' and (a.details->>'duration_seconds')~'^[1-9][0-9]*$')) connected,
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
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'stage',s.name,'state',s.outcome,'amount',d.details->>'amount','currency',d.details->>'currency','origin',d.details->>'originating_rep','owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'accepted',exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null),'handed',exists(select from public.sales_handoffs h where h.deal_id=d.id))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=$1 and d.kind='deal' and not d.archived) end);
end $function$;

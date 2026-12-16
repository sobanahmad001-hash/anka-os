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
 'agents',case when manager then (select jsonb_agg(to_jsonb(a)||jsonb_build_object('mapped',exists(select from sales_private.callhippo_agents ca where ca.organization_id=$1 and ca.user_id=a.id))) from sales_private.contact_agents($1) a) end,
 'exceptions',case when manager then (select jsonb_agg(z) from (select x.call_sid,x.received_at,x.outcome,x.pending_event->>'callType' direction,x.pending_event->>'status' status,
 v.evidence, x.processing_version=1 and x.pending_event is not null and exists(select from sales_private.callhippo_attempts ca where ca.organization_id=sales_work_board.org and ca.call_sid=x.call_sid) bound
 from public.sales_callhippo_receipts x left join sales_private.receipt_review v on v.org=x.organization_id and v.sid=x.call_sid where x.organization_id=sales_work_board.org and x.activity_id is null order by v.reviewed_at nulls first,x.received_at desc limit 100) z) end,
 'calls',case when manager then (select jsonb_agg(to_jsonb(s)) from (select outcome, count(*) total,max(received_at) latest,
 count(*) filter(where processing_version=1 and pending_event->>'email' is null) missing_email,
 count(*) filter(where received_at<now()-interval '1 hour') aged from public.sales_callhippo_receipts where organization_id=$1 and activity_id is null group by outcome) s) end,
 'stock',case when manager then (select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from sales_private.prospects where org_id=$1 group by state) s) end,
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'stage',s.name,'state',s.outcome,'owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'accepted',exists(select from sales_private.delivery_intake i where i.deal=d.id and i.accepted_at is not null),'handed',exists(select from public.sales_handoffs h where h.deal_id=d.id))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=$1 and d.kind='deal' and not d.archived) end);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_prospect_list(org uuid, batch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 if batch_id is null then
  return (select coalesce(jsonb_agg(b order by b.started desc),'[]') from
   (select batch,label,count(*) total,min(created_at) started from sales_private.prospects where org_id=org group by batch,label) b);
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'state',p.state,'revision',p.revision,
 'intel',(select jsonb_build_object('state',i.state,'report',i.report,'ai_state',i.ai_state,'hunter',i.hunter_result,'checked',i.finished)
 from sales_private.intel i where i.org=$1 and i.subject=p.id and i.fingerprint=sales_private.intel_key(p.person) limit 1),'person',p.person,'evidence',p.evidence,'history',p.history,'owner',r.owner_id,'archived',r.archived)
 order by p.person->>'company',p.id),'[]') from sales_private.prospects p left join public.sales_records r on r.id=p.contact_id
 where p.org_id=org and p.batch=batch_id);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_prospect_action(org uuid, request_id uuid, action text, items jsonb, label text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); prior sales_private.prospect_requests; lookup jsonb; p sales_private.prospects; rec public.sales_records;
 item jsonb; d jsonb; ev jsonb; keys text[]; hits uuid[]; reason text; fingerprint text; output jsonb; note jsonb;
 dest uuid; contact uuid; company uuid; old_owner uuid; firm text; title text; affected int=0; skipped jsonb='{}'; i int=0;
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 if request_id is null or action is null or action not in ('import','enrich','research','approve','suppress','assign','reassign')
 or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 1000
 or octet_length(items::text)>5000000 then raise exception 'Choose 1 to 1,000 prospects';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 fingerprint=md5(jsonb_build_array(action,items,label)::text);
 select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
 if found then
  if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed';end if;
  return prior.result;
 end if;
 select coalesce(jsonb_object_agg(k,v),'{}') into lookup from (
  select k,jsonb_agg(jsonb_build_array(r.id,case when sales_private.prospect_blocked(r.details) then 3 when r.archived then 2 else 1 end)) v
  from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
  where r.organization_id=org and r.kind='contact' group by k
 ) snapshot;
 for item in select value from jsonb_array_elements(items) loop
  i=i+1;reason=null;old_owner=null;dest=null;company=null;
  note=jsonb_build_object('action',action,'actor',actor,'at',now());
  if action in ('import','enrich') then
   select coalesce(jsonb_object_agg(key,trim(value)),'{}') into d from jsonb_each_text(item)
   where nullif(trim(value),'') is not null and key in ('name','company','industry','category','review_group','hold_reason','listing_id','other_emails','license','licensee','license_status','permit','permit_date','website','place_id','city','address','owner','owner_source','main_phone','direct_phone','public_email','verified_email','verification_source','research','suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked');
   if coalesce(item->>'source_url','') !~* '^https?://[^[:space:]/]+[^[:space:]]*$'
    or coalesce(item->>'source_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (item->>'source_date')::date>current_date
    or coalesce(item->>'source','') not in ('Apify','License','Permit','Anka','Hunter','Other')
    then raise exception 'Row % needs a source, URL and observation date',i;end if;
   if d ? 'owner' and coalesce(d->>'owner_source','') !~* '^https?://[^[:space:]]+$' then raise exception 'Row % needs independent owner evidence',i;end if;
   if d ? 'verified_email' and (coalesce(d->>'verification_source','') !~* '^https?://[^[:space:]]+$' or d->>'verified_email' !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then raise exception 'Row % needs email verification evidence',i;end if;
   if item->>'source'='Hunter' then
    if action<>'enrich' or d ? 'owner' then raise exception 'Hunter is only for selected email enrichment';end if;
    d=jsonb_strip_nulls(jsonb_build_object('verified_email',d->>'verified_email','verification_source',d->>'verification_source','public_email',d->>'public_email'));
   end if;
   ev=jsonb_build_object('source',item->>'source','url',item->>'source_url','date',item->>'source_date','facts',d);
   keys=sales_private.prospect_keys(d);
   if keys is null then raise exception 'Row % needs a phone, email, license, place ID or website',i;end if;
   select array_agg(z.id) into hits from sales_private.prospects z where z.org_id=org and z.match_keys && keys;
   reason=sales_private.prospect_conflict(lookup,keys,null);
   if action='import' then
    if coalesce(d->>'company',d->>'name') is null or coalesce(d->>'industry','') not in ('HVAC','U.S. Real Estate') then raise exception 'Row % needs a company or name and industry',i;end if;
    if hits is not null then reason=coalesce(reason,'pool');end if;
    if sales_private.prospect_blocked(item) then
      update sales_private.prospects z set state='blocked',revision=revision+1,history=history||jsonb_build_array(note||jsonb_build_object('action','suppression match'))
       where z.org_id=org and z.id=any(hits) and z.state in ('review','ready');
    end if;
    if reason is null then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(coalesce(nullif(trim(label),''),'Lead batch'),120),d,keys,jsonb_build_array(ev),
     case when sales_private.prospect_blocked(item) then 'blocked' when d->>'review_group'='Hold' then 'hold' else 'review' end,jsonb_build_array(note));
    elsif d ? 'listing_id' and not exists(select from sales_private.prospects z where z.org_id=org and z.person->>'listing_id'=d->>'listing_id') then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(label,120),d||jsonb_build_object('hold_reason',reason||' match'),keys,jsonb_build_array(ev),'duplicate',jsonb_build_array(note));
    end if;
   else
    select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
    if p.revision is distinct from (item->>'revision')::int then raise exception 'Refresh the batch before enrichment';end if;
    if p.state not in ('review','ready') then reason='unavailable';
    elsif exists(select from unnest(hits) h where h<>p.id) then reason='ambiguous';
    elsif item->>'source'='Hunter' and (p.person ? 'verified_email' or (p.person ? 'public_email' and lower(coalesce(d->>'verified_email',''))<>lower(p.person->>'public_email'))) then reason='skip_verified_or_mismatch';
    elsif item->>'source'<>'Hunter' and not (keys && p.match_keys) then reason='no_match';
    elsif p.evidence @> jsonb_build_array(ev) then reason='duplicate_source';end if;
    if reason is null then
     d=d||(p.person-'brief');
     update sales_private.prospects set person=d,match_keys=sales_private.prospect_keys(d),evidence=evidence||jsonb_build_array(ev),
       state=case when sales_private.prospect_blocked(item) then 'blocked' else 'review' end,revision=revision+1,history=history||jsonb_build_array(note)
       where id=p.id;
    end if;
   end if;
   if reason is not null then skipped=jsonb_set(skipped,array[reason],to_jsonb(coalesce((skipped->>reason)::int,0)+1));continue;end if;
  else
   select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
   if p.revision is distinct from (item->>'revision')::int then raise exception 'Batch changed. Refresh before continuing.';end if;
   d=p.person;
   if p.state in ('blocked','duplicate') or sales_private.prospect_blocked(d) then raise exception 'Suppressed prospect';end if;
   if action='suppress' then
    if p.contact_id is not null then raise exception 'Assigned contacts must be reviewed in CRM';end if;
    update sales_private.prospects set state='blocked',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   elsif action='research' then
    if p.state not in ('review','ready','hold') then raise exception 'Research unassigned leads only'; end if;
    update sales_private.prospects set person=d||jsonb_build_object('brief',concat_ws(' ',
      coalesce(d->>'company',d->>'name')||coalesce(' · '||(d->>'city'),'')||'.',
      'License on file: '||(d->>'license')||coalesce(' ('||(d->>'license_status')||')','')||'.',
      'Permit listed: '||(d->>'permit')||coalesce(' on '||(d->>'permit_date'),'')||'.',
      case when d ? 'owner' then 'Owner evidence attached for '||(d->>'owner')||'.' else 'Owner unconfirmed. Ask who oversees operations.' end,
      d->>'research',
      case when d->>'industry'='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new inquiries are assigned and followed up.' end)),
      history=history||jsonb_build_array(note),revision=revision+1 where id=p.id;
   elsif action='approve' then
    if p.state not in ('review','hold') or coalesce(d->>'main_phone',d->>'direct_phone',d->>'verified_email',d->>'public_email') is null
     or sales_private.prospect_conflict(lookup,p.match_keys,null) is not null then raise exception 'Review needs a reachable, unique prospect';end if;
    update sales_private.prospects set state='ready',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   else
    dest=(item->>'agent')::uuid;
    if not exists(select from sales_private.invitations a where a.organization_id=org and a.user_id=dest and a.access_level='rep')
    then raise exception 'Choose a Sales agent with access';end if;
    if sales_private.prospect_conflict(lookup,p.match_keys,p.contact_id) is not null then raise exception 'Contact conflict. Review again.';end if;
    firm=d->>'company';title=coalesce(d->>'name',d->>'owner',firm);
    if action='assign' then
     if p.state<>'ready' or p.contact_id is not null then raise exception 'Approve each unassigned prospect first';end if;
     insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',title,dest,d||jsonb_strip_nulls(jsonb_build_object('phone',coalesce(nullif(trim(d->>'main_phone'),''),d->>'direct_phone'),
      'email',coalesce(nullif(trim(d->>'public_email'),''),d->>'verified_email'),'company_name',firm,'company_website',d->>'website','prospect_sources',p.evidence)))
      returning id into contact;
    else
     if p.state<>'assigned' then raise exception 'Only assigned leads can move';end if;
     select * into strict rec from public.sales_records where id=p.contact_id and organization_id=org and kind='contact' for update;
     if rec.archived or sales_private.prospect_blocked(rec.details) or rec.owner_id is distinct from (item->>'owner')::uuid or rec.owner_id=dest
      then raise exception 'Owner changed, archived, suppressed or already assigned';end if;
     contact=rec.id;old_owner=rec.owner_id;
     update public.sales_records set owner_id=dest where id=contact;
     update public.sales_tasks set assignee_id=dest where record_id=contact and assignee_id=old_owner and completed_at is null;
     delete from public.sales_relations where record_id=contact and relation='company';
    end if;
    if firm is not null then
     select r.id into company from public.sales_records r where r.organization_id=org and r.kind='company'
      and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(trim(firm)) order by r.created_at limit 1;
     if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
       values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',d->>'industry','website',d->>'website'))) returning id into company;
     end if;
     insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    end if;
    update sales_private.prospects set state='assigned',revision=revision+1,contact_id=contact,
     history=history||jsonb_build_array(note||jsonb_build_object('from',old_owner,'to',dest)) where id=p.id;
   end if;
  end if;
  affected=affected+1;
 end loop;
 output=jsonb_build_object('changed',affected,'skipped',skipped,'request',request_id);
 insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,output);
 return output;
end $function$;

CREATE OR REPLACE FUNCTION sales_private.claim_batch(org uuid, request_id uuid, quantity integer, source_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); policy sales_private.acquisition_policies; available int; candidate sales_private.prospects;
  prior sales_private.prospect_requests; crm_keys jsonb; fingerprint text; acquired int=0; result jsonb; contact uuid; company uuid; firm text; phone text;
begin
  if public.sales_invited_role(org) is distinct from 'rep' then raise exception 'Sales agent required'; end if;
  if quantity is null or quantity not between 1 and 1000 or request_id is null then raise exception 'Choose 1 to 1,000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
  fingerprint=coalesce('generation:'||source_batch::text||':','acquisition:')||quantity;
  select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
  if found then
    if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed'; end if;
    return prior.result;
  end if;
  available=least(quantity,(public.sales_acquisition_status(org)->>'remaining')::int);
  select * into policy from sales_private.acquisition_policies p where p.org_id=org and p.agent_id=actor;
  if available>0 then
    select coalesce(jsonb_object_agg(k,true),'{}') into crm_keys
      from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
      where r.organization_id=org and r.kind='contact';
  end if;
  for candidate in select p.* from sales_private.prospects p
    where available>0 and p.org_id=org and p.batch=coalesce(source_batch,policy.batch_id) and p.state='ready' and p.contact_id is null
      and p.person->>'industry'=policy.sector and lower(trim(p.person->>'city'))=lower(policy.city)
      and nullif(trim(p.person->>'company'),'') is not null and nullif(trim(p.person->>'hold_reason'),'') is null
      and lower(coalesce(p.person->>'review_group',''))<>'hold' and not sales_private.prospect_blocked(p.person) and not sales_private.sales_stopped(org,null,p.person,'phone')
      and jsonb_array_length(p.evidence)>0 and cardinality(p.match_keys)>0
      and not exists(select from sales_private.prospects other where other.org_id=org and other.id<>p.id and other.match_keys && p.match_keys)
    order by p.created_at,p.id
  loop
    exit when acquired>=available;
    phone=coalesce(sales_private.call_number(candidate.person->>'main_phone'),sales_private.call_number(candidate.person->>'direct_phone'));
    if phone is null or crm_keys ?| candidate.match_keys then continue; end if;
    firm=trim(candidate.person->>'company');
    insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',coalesce(nullif(candidate.person->>'name',''),nullif(candidate.person->>'owner',''),firm),actor,
      candidate.person||jsonb_strip_nulls(jsonb_build_object('phone',phone,'company_name',firm,'company_website',candidate.person->>'website',
        'prospect_zone',coalesce(nullif(candidate.person->>'prospect_zone',''),policy.timezone),'email',coalesce(nullif(trim(candidate.person->>'public_email'),''),candidate.person->>'verified_email'),'prospect_sources',candidate.evidence,
        'brief',coalesce(nullif(candidate.person->>'brief',''),concat_ws(' ',firm||' · '||policy.city||'.',
          case when candidate.person ? 'owner_source' and candidate.person ? 'owner' then 'Owner evidence on file for '||(candidate.person->>'owner')||'.' else 'Owner unconfirmed.' end,
          case when policy.sector='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new property inquiries are assigned and followed up.' end)),
        'acquisition_source',case when source_batch is null then 'Manager-approved pool' else 'Assigned territory search' end))) returning id into contact;
    select r.id into company from public.sales_records r where r.organization_id=org and r.owner_id=actor and r.kind='company'
      and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at limit 1;
    if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
        values(org,'company',firm,actor,jsonb_strip_nulls(jsonb_build_object('industry',policy.sector,'website',candidate.person->>'website'))) returning id into company;
    end if;
    insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(contact,actor,'Initial call',now(),'first');
    insert into sales_private.acquisition_grants(prospect_id,contact_id,org_id,agent_id) values(candidate.id,contact,org,actor);
    update sales_private.prospects set state='assigned',contact_id=contact,revision=revision+1,
      history=history||jsonb_build_array(jsonb_build_object('action','claim','actor',actor,'at',now(),'request',request_id)) where id=candidate.id;
    acquired=acquired+1;
  end loop;
  result=jsonb_build_object('requested',quantity,'claimed',acquired,'available_before',available);
  insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,result);
  return result;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_generation_collect(org uuid, request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j sales_private.lead_searches; s jsonb; d jsonb; keys text[]; res jsonb; ready int=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 s=public.sales_acquisition_status(org);
 select * into strict j from sales_private.lead_searches where id=request_id and org_id=org and agent=auth.uid() for update;
 if j.phase='done' then return j.result;end if;
 if j.phase<>'staged' then raise exception 'Results unavailable';end if;
 if not coalesce((s->>'generation')::boolean and s->>'sector'=j.criteria->>'industry' and s->>'city'=j.criteria->>'city' and s->>'state'=j.criteria->>'state',false) then raise exception 'Territory changed';end if;
 for d in select value from jsonb_array_elements(j.result) loop
   keys=sales_private.prospect_keys(d);
   if d->>'review_group' is distinct from 'Review' or nullif(d->>'hold_reason','') is not null or coalesce(d->>'company','')='' or keys is null
      or lower(coalesce(d->>'category','')) <> all(case when s->>'sector'='HVAC' then array['hvac contractor','air conditioning contractor','air conditioning repair service','heating contractor'] else array['real estate agent','real estate agency','real estate broker','commercial real estate agency'] end)
      or d->>'industry' is distinct from s->>'sector' or lower(d->>'city') is distinct from lower(s->>'city') or sales_private.prospect_blocked(d)
      or sales_private.call_number(d->>'main_phone') is null or coalesce(d->>'source_url','') !~ '^https://'
      or exists(select from sales_private.prospects p where p.org_id=org and p.match_keys && keys)
      or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and sales_private.prospect_keys(r.details) && keys)
      then continue;end if;
   insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state)
   values(org,j.batch_id,'Agent discovery · '||(s->>'city'),d,keys,jsonb_build_array(jsonb_build_object('source','Apify','url',d->>'source_url','date',d->>'source_date')),'review');
   ready=ready+1;
 end loop;
 res=jsonb_build_object('claimed',0,'pending_review',ready,'eligible',ready,'phase','done','cost',j.actual_usd);
 update sales_private.lead_searches set result=res,phase='done' where id=j.id;
 return res;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_call_context(target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.sales_records; actor uuid=auth.uid(); access_name text;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only') then raise insufficient_privilege;end if;
 select * into r from public.sales_records where id=target and kind='contact' and not archived;
 if not found then raise insufficient_privilege;end if;
 access_name=public.sales_role(r.organization_id);
 if not (coalesce(access_name,'') in ('admin','manager') or (coalesce(access_name,'')='rep' and r.owner_id is not distinct from actor)) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'audit',(select jsonb_build_object('industry',a.result->'industry','firm',a.result->'firm','site',a.result->'site','evidence',a.result->'evidence','identities',a.result->'identities',
    'service',a.result->'service','question',a.result->'question','listen',a.result->'listen','hypothesis',a.result->'hypothesis','created_at',a.created_at)
    from public.sales_research_runs a where a.organization_id=r.organization_id and a.contact_id=r.id and a.status='complete' and a.mode='research'
    order by a.created_at desc limit 1),
  'history',coalesce((select jsonb_agg(h order by h.occurred_at desc) from
   (select a.id,a.kind,a.summary,a.occurred_at,a.details->>'rep_notes' notes,a.details->>'duration_seconds' seconds,
    case when public.sales_can_play_recording(a.id) then (select cr.analysis from public.sales_call_recordings cr where cr.activity_id=a.id) end recap,sales_private.business_outcome(a.details) outcome
    from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 30) h),'[]'),
  'completed',coalesce((select jsonb_agg(t order by t.completed_at desc) from
   (select t.id,t.title,t.due_at,t.completed_at from public.sales_tasks t where t.record_id=r.id and t.completed_at is not null order by t.completed_at desc limit 15) t),'[]')
 );
end $function$;

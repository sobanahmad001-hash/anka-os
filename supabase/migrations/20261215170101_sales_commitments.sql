-- Sales workflow. No historical calls, ownership or contact preferences are inferred.
alter table public.sales_tasks add column work_type text not null default 'task'
 check(work_type in ('task','promise','retry','interested','appointment','nurture','declined','first','proposal'));
create table sales_private.sales_commands(
 actor uuid not null, request uuid not null, contact uuid not null, payload jsonb not null,
 saved timestamptz not null default now(), primary key(actor,request));
create table sales_private.sales_stops(
 contact uuid not null, org uuid not null, channel text not null check(channel in ('phone','email','all')),
 keys text[], actor uuid not null, stopped timestamptz default now(), primary key(contact,channel));
create table sales_private.sales_meetings(
 id uuid primary key, org uuid not null, contact uuid not null references public.sales_records(id),
 booked_by uuid not null, closer uuid not null, starts timestamptz not null, ends timestamptz not null,
 zone text not null, link text, invite text not null, problem text not null, answer text not null, next_step text not null,
 state text not null default 'pending', revision int not null default 1, deal uuid references public.sales_records(id),
 accepted_at timestamptz, result text, check(ends>starts and isfinite(starts) and isfinite(ends)));
create index sales_meetings_contact on sales_private.sales_meetings(contact);
alter table sales_private.sales_commands enable row level security;
alter table sales_private.sales_stops enable row level security;
alter table sales_private.sales_meetings enable row level security;
revoke all on sales_private.sales_meetings,sales_private.sales_stops,sales_private.sales_commands from public,anon,authenticated,anka_sales_only;

create function sales_private.sales_category(outcome text) returns text language sql immutable set search_path='' as $$
 select case outcome when 'Callback requested' then 'promise' when 'Interested' then 'interested'
 when 'Appointment booked' then 'appointment' when 'Not interested' then 'declined'
 when 'No answer' then 'retry' when 'Left voicemail' then 'retry' when 'Nurture' then 'nurture' else 'task' end
$$;
create function sales_private.sales_keys(d jsonb) returns text[] language sql immutable set search_path='' as $$
 select array(select k from unnest(sales_private.prospect_keys(d)) k where left(k,2) in ('p:','e:'))
$$;
create function sales_private.sales_stopped(o uuid,c uuid,d jsonb,ch text) returns boolean language sql stable security definer set search_path='' as $$
 select sales_private.prospect_blocked(case when ch='phone' then d-'unsubscribed' else d-'do_not_call'-'dnc' end)
 or (ch='email' and lower(coalesce(d->>'do_not_email','')) in ('true','yes','1'))
 or exists(select from sales_private.sales_stops s where s.org=o and s.channel in ('all',ch)
 and (s.contact=c or s.keys && sales_private.sales_keys(d)))
$$;
create function sales_private.sales_declined(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select a.details->>'outcome'='Not interested' from public.sales_activities a
 where record_id=c and a.details->>'outcome' in ('Not interested','Reopened')
 order by occurred_at desc,id desc limit 1),false)
$$;
create function sales_private.sales_task_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.sales_records;
begin
 if tg_op='INSERT' and new.work_type='task' and new.activity_id is not null then
 new.work_type=coalesce((select sales_private.sales_category(a.details->>'outcome') from public.sales_activities a where a.id=new.activity_id and a.record_id=new.record_id),'task');end if;
 if new.completed_at is null then
 select * into r from public.sales_records where id=new.record_id;
 if r.kind='contact' and (new.work_type='declined' or
 (new.work_type in ('promise','retry','interested','first','nurture') and
 (sales_private.sales_declined(r.id) or sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone'))))
 then raise exception 'Review the decline or contact preference before scheduling';end if;
 end if;
 return new;
end $$;
create trigger sales_task_guard before insert or update of due_at,completed_at on public.sales_tasks for each row execute function sales_private.sales_task_guard();

create function sales_private.sales_identity_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='contact' and not new.archived and (tg_op='INSERT' or old.owner_id is distinct from new.owner_id or old.archived or sales_private.sales_keys(new.details) is distinct from sales_private.sales_keys(old.details)) then
 if exists(select from sales_private.sales_stops s where s.org=new.organization_id and s.channel='all' and (s.contact=new.id or s.keys && sales_private.sales_keys(new.details))) then raise exception 'Contact suppressed. Review source and consent';end if;
 if tg_op='INSERT' and exists(select from public.sales_records r where r.organization_id=new.organization_id and r.kind='contact' and r.archived and sales_private.sales_keys(r.details) && sales_private.sales_keys(new.details)) then raise exception 'Archived match needs review';end if;
 end if;
 return new;
end $$;
revoke all on function sales_private.sales_identity_guard() from public,anon,authenticated,anka_sales_only;
create trigger sales_identity_guard before insert or update of owner_id,details,archived on public.sales_records for each row execute function sales_private.sales_identity_guard();
create function sales_private.sales_first_action() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.sales_records;
begin
 select * into r from public.sales_records where id=new.id and kind='contact' and not archived and owner_id is not null;
 if not found or not exists(select from sales_private.contact_agents(r.organization_id) x where x.id=r.owner_id)
 or sales_private.sales_stopped(r.organization_id,r.id,r.details,'phone') or sales_private.sales_declined(r.id) then return null;end if;
 if tg_op='UPDATE' then
 update public.sales_tasks set assignee_id=r.owner_id where record_id=r.id and completed_at is null and assignee_id=old.owner_id;
 end if;
 if not exists(select from public.sales_tasks where record_id=r.id and completed_at is null)
 and not exists(select from public.sales_activities where record_id=r.id) then
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type) values(r.id,r.owner_id,'Review research and prepare first contact',now()+interval '1 day','first');
 end if;
 return null;
end $$;
create constraint trigger sales_first_action after insert or update of owner_id on public.sales_records
 deferrable initially deferred for each row when (new.kind='contact' and new.owner_id is not null)
 execute function sales_private.sales_first_action();

create function public.sales_work_action(target uuid,request_id uuid,p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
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
 if op='accept' and (m.state<>'pending' or m.invite='pending') then raise exception 'Record an invite or manual confirmation first';end if;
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
end $$;
revoke all on function public.sales_work_action(uuid,uuid,jsonb) from public,anon;
grant execute on function public.sales_work_action(uuid,uuid,jsonb) to authenticated,anka_sales_only;

create function public.sales_work_orgs() returns setof uuid language sql stable security definer set search_path='' as $$
 select organization_id from sales_private.invitations where user_id=auth.uid() and access_level in ('manager','rep') order by 1
$$;
create function public.sales_work_board(org uuid, target uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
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
 case when sales_private.sales_stopped(org,r.id,r.details,'phone') or exists(select from blocked where k && sales_private.sales_keys(r.details)) then 'Phone restricted'
 when sales_private.sales_declined(r.id) then 'Declined'
 when n.num is null then 'Check number' when n.n>1 then 'Shared number' end blocker,
 sales_private.sales_declined(r.id) declined,sales_private.sales_stopped(org,r.id,r.details,'email') email_stop,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id order by occurred_at desc limit 1) last_touch,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id and a.kind='Email' and a.details->>'direction'='in' and not exists(select from public.sales_activities b where b.record_id=r.id and b.kind='Email' and b.occurred_at>a.occurred_at) order by occurred_at desc limit 1) reply,
 coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,
 'category',case when t.work_type='task' then sales_private.sales_category(a.details->>'outcome') else t.work_type end) order by t.due_at)
 from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id where t.record_id=r.id and t.completed_at is null),'[]') tasks,
 coalesce((select jsonb_agg(to_jsonb(m) order by m.starts desc) from sales_private.sales_meetings m where m.contact=r.id),'[]') meetings
 from public.sales_records r left join numbers n on n.num=sales_private.call_number(r.details->>'phone')
 where r.organization_id=org and r.kind='contact' and not r.archived and (manager or r.owner_id=actor) and (target is null or r.id=target))
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(rows)),'[]')) into result from rows;
 if target is not null then return result;end if;
 return result||jsonb_build_object(
 'closers',(select jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(trim(p.full_name),''),u.email))) from auth.users u left join public.profiles p on p.id=u.id
 where u.id in (select user_id from sales_private.invitations where organization_id=org union select user_id from public.organization_memberships where organization_id=org)
 and sales_private.callhippo_role(org,u.id) in ('manager','admin')),
 'agents',case when manager then (select jsonb_agg(to_jsonb(a)||jsonb_build_object('mapped',exists(select from sales_private.callhippo_agents ca where ca.organization_id=org and ca.user_id=a.id))) from sales_private.contact_agents(org) a) end,
 'calls',case when manager then (select jsonb_agg(to_jsonb(s)) from (select outcome, count(*) total,max(received_at) latest,
 count(*) filter(where processing_version=1 and pending_event->>'email' is null) missing_email,
 count(*) filter(where received_at<now()-interval '1 hour') aged from public.sales_callhippo_receipts where organization_id=org and activity_id is null group by outcome) s) end,
 'stock',case when manager then (select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from sales_private.prospects where org_id=org group by state) s) end,
 'deals',case when manager then (select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'stage',s.name,'state',s.outcome,'owner',d.owner_id,'milestone',d.details->>'decision','closed_at',d.details->>'closed_at','decision',d.details->>'expected close date','due',(select min(t.due_at) from public.sales_tasks t where t.record_id=d.id and t.completed_at is null),'handed',exists(select from public.sales_handoffs h where h.deal_id=d.id))) from public.sales_records d join public.sales_stages s on s.id=d.stage_id where d.organization_id=org and d.kind='deal' and not d.archived) end);
end $$;
create function public.sales_checked_phone(target uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare o uuid; row_data jsonb;
begin
 select organization_id into o from public.sales_records where id=target;
 row_data=public.sales_work_board(o,target)#>'{rows,0}';
 if row_data is null or row_data->>'blocker' is not null then raise exception 'Calling unavailable. Review ownership, preferences and phone exceptions.';end if;
 return sales_private.call_number(row_data#>>'{details,phone}');
end $$;
revoke all on function public.sales_checked_phone(uuid),public.sales_work_board(uuid,uuid),public.sales_work_orgs() from public,anon;
grant execute on function public.sales_checked_phone(uuid),public.sales_work_board(uuid,uuid),public.sales_work_orgs() to authenticated,anka_sales_only;
revoke all on function sales_private.sales_category(text),sales_private.sales_keys(jsonb),sales_private.sales_stopped(uuid,uuid,jsonb,text),sales_private.sales_declined(uuid),sales_private.sales_first_action(),sales_private.sales_task_guard() from public,anon,authenticated,anka_sales_only;


create function sales_private.sales_email_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.sales_records;
begin
 if new.direction='out' then
 select * into strict r from public.sales_records where id=new.contact_id;
 if sales_private.sales_stopped(r.organization_id,r.id,r.details,'email') or sales_private.sales_declined(r.id) then raise exception 'Email restricted';end if;
 end if;
 return new;
end $$;
revoke all on function sales_private.sales_email_guard() from public,anon,authenticated,anka_sales_only;
create trigger sales_email_guard before insert on sales_private.agent_mail for each row execute function sales_private.sales_email_guard();
CREATE OR REPLACE FUNCTION public.sales_contact_intake(org uuid, entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); role_name text=public.sales_role(org); dest uuid; item jsonb; person text; firm text; email text; phone text; sector text;
 reasons jsonb='[]'; added int=0; skipped int=0; contact uuid; company uuid; keys text[];
begin
 if actor is null or coalesce(role_name,'') not in ('admin','manager','rep') then raise exception 'Sales access required';end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 1000 or octet_length(entries::text)>2000000 then raise exception 'Use 1 to 1,000 contacts';end if;
 dest=case when role_name='rep' then actor end;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  person=trim(item->>'name');firm=nullif(trim(item->>'company'),'');email=nullif(lower(trim(item->>'email')),'');phone=nullif(trim(item->>'phone'),'');
  sector=nullif(trim(item->>'industry'),'');
  if coalesce(person,'')='' or length(person)>300 or length(firm)>300 or length(email)>254 or length(phone)>60 or length(sector)>80 then raise exception 'Check name, company, email, phone and industry';end if;
  if jsonb_array_length(entries)>1 and email is null and phone is null then raise exception 'Each imported contact needs an email or phone';end if;
  sector=case when lower(sector)='hvac' then 'HVAC' when lower(sector) in ('real estate','us real estate','u.s. real estate','us properties') then 'U.S. Real Estate' else sector end;
  keys=sales_private.prospect_keys(jsonb_build_object('email',email,'phone',phone));
  if sales_private.sales_stopped(org,null,item,'phone') or sales_private.sales_stopped(org,null,item,'email') then
 reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped+1,'reason','Restricted'));skipped=skipped+1;continue;end if;
 if exists(select from sales_private.prospects p where p.org_id=org and p.match_keys&&keys)
  or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and
  ((email is not null and lower(trim(r.details->>'email'))=email) or (phone is not null and length(regexp_replace(phone,'[^0-9]','','g'))>=7 and right(regexp_replace(r.details->>'phone','[^0-9]','','g'),10)=right(regexp_replace(phone,'[^0-9]','','g'),10) and (r.archived or lower(trim(r.name))=lower(person) or sales_private.prospect_blocked(r.details)))
   or (email is null and phone is null and lower(trim(r.name))=lower(person) and coalesce(lower(trim(r.details->>'company_name')),'')=coalesce(lower(firm),'')))) then reasons=reasons||jsonb_build_array(jsonb_build_object('row',added+skipped+1,'reason',case
 when role_name='rep' then 'Duplicate or restricted'
 when exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and r.archived and sales_private.sales_keys(r.details)&&keys) then 'Archived match'
 when exists(select from sales_private.prospects p where p.org_id=org and p.match_keys&&keys) then 'Private pool match' else 'Existing or restricted contact' end));
 skipped=skipped+1;continue;end if;
  company=null;
  if firm is not null and dest is not null then
   select id into company from public.sales_records r where r.organization_id=org and r.kind='company' and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at,id limit 1;
   if company is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector))) returning id into company;end if;
  end if;
  insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,dest,jsonb_strip_nulls(jsonb_build_object('industry',sector,'company_name',firm,'email',email,'phone',phone,'source',left(coalesce(nullif(trim(item->>'source'),''),'Direct intake'),200),'company_website',left(item->>'website',500),'company_source_url',left(item->>'source_url',500),'brief',left(item->>'brief',2000),'email_evidence',case when email is not null then 'Unverified' end))) returning id into contact;
  if company is not null then insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');end if;
  added=added+1;
 end loop;
 return jsonb_build_object('reasons',reasons,'added',added,'skipped',skipped,'contact_id',case when added=1 then contact end);
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_generation_configure(org uuid, agent uuid, policy jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare capacity int=coalesce((policy->>'normal_limit')::int,20); selected_batch uuid; region text=upper(trim(policy->>'state')); days int[];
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
    phone=coalesce(sales_private.call_number(candidate.person->>'direct_phone'),sales_private.call_number(candidate.person->>'main_phone'));
    if phone is null or crm_keys ?| candidate.match_keys then continue; end if;
    firm=trim(candidate.person->>'company');
    insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',coalesce(nullif(candidate.person->>'name',''),nullif(candidate.person->>'owner',''),firm),actor,
      candidate.person||jsonb_strip_nulls(jsonb_build_object('phone',phone,'company_name',firm,'company_website',candidate.person->>'website',
        'email',coalesce(candidate.person->>'verified_email',candidate.person->>'public_email'),'prospect_sources',candidate.evidence,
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
end $function$
;

-- Inquiries stay private, outside outbound lists until assigned.
create table sales_private.inbound_hours(
 org uuid primary key references public.organizations(id), zone text not null,
 start_hour int not null check(start_hour between 0 and 23), end_hour int not null check(end_hour between 1 and 24), weekdays boolean not null, check(start_hour<end_hour));
create table sales_private.inbound_cases(
 org uuid not null references public.organizations(id), request uuid not null, source text not null check(source in ('Website','Email','Phone','WhatsApp','Facebook','Instagram','LinkedIn','Referral')),
 payload jsonb not null, created_at timestamptz not null default now(), version int not null default 1,
 agent uuid, contact uuid references public.sales_records on delete set null, deal uuid unique references public.sales_records on delete set null, task uuid references public.sales_tasks on delete set null,
 stage text not null default 'New', responded timestamptz,qualified_at timestamptz,
 amount numeric(14,2) not null default 0 check(amount>=0), reason text, follow timestamptz,
 deadlines timestamptz[] not null, level int not null default 0,history jsonb not null default '[]',primary key(org,request));
create index inbound_order on sales_private.inbound_cases(org,created_at desc);
create table sales_private.inbound_cost(org uuid references public.organizations, campaign text, spend numeric(14,2) not null check(spend>=0), primary key(org,campaign));
alter table sales_private.inbound_cost enable row level security;
alter table sales_private.inbound_cases enable row level security;
alter table sales_private.inbound_hours enable row level security;
revoke all on sales_private.inbound_hours,sales_private.inbound_cases,sales_private.inbound_cost from public,anon,authenticated;
create function sales_private.ib_due(o uuid,at_time timestamptz,n int) returns timestamptz language plpgsql stable set search_path='' as $$
declare cfg sales_private.inbound_hours; t timestamp; closing timestamp; remaining interval:=make_interval(mins=>n);
begin
 select * into cfg from sales_private.inbound_hours where org=o;
 if not found then return at_time+remaining; end if;
 t:=at_time at time zone cfg.zone;
 for i in 1..10 loop
 if not cfg.weekdays or extract(isodow from t)<=5 then
 t:=greatest(t,t::date+make_interval(hours=>cfg.start_hour));
 closing:=t::date+make_interval(hours=>cfg.end_hour);
 if t+remaining<=closing then return (t+remaining) at time zone cfg.zone;end if;
 remaining:=remaining-greatest(interval '0',closing-t);
 end if;
 t:=t::date+1;
 end loop;
 raise exception 'Invalid schedule';
end $$;
create function sales_private.ib_team(o uuid) returns table(uid uuid, label text, tier text) language sql stable set search_path='' as $$
 select distinct on (id) id,display,t from (
 select a.id,a.label display,'rep' t from sales_private.contact_agents(o) a
 union all select m.user_id,coalesce(p.full_name,'Sales lead'),case when m.role='system_owner' then 'owner' else 'manager' end
 from public.organization_memberships m left join public.profiles p on p.id=m.user_id left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=o and m.status='active' and m.member_kind='team' and (m.role in ('system_owner','operations_admin') or a.access_level='manager')
 union all select i.user_id,coalesce(p.full_name,'Sales manager'),'manager' from sales_private.invitations i left join public.profiles p on p.id=i.user_id where i.organization_id=o and i.access_level='manager' and i.user_id is not null
 ) s order by id,case t when 'owner' then 0 when 'manager' then 1 else 2 end
$$;
create function sales_private.ib_notify(r sales_private.inbound_cases,kind text,msg text) returns void language sql set search_path='' as $$
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 select r.org,t.uid,'review_required',msg,r.source||' · Open Inbound in Sales','sales_inquiry',r.request,'/sphere/sales'
 from sales_private.ib_team(r.org) t where case kind when 'team' then t.tier in ('manager','owner') when 'owner' then t.tier='owner' when 'manager' then t.tier='manager' or (t.tier='owner' and not exists(select from sales_private.ib_team(r.org) m where m.tier='manager')) else t.uid=r.agent end
$$;
create function sales_private.ib_add(o uuid,k uuid,ch text,d jsonb,c uuid default null) returns void language plpgsql set search_path='' as $$
declare r sales_private.inbound_cases;
begin
 if k is null or jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>16000 or coalesce(length(trim(d->>'name')),0) not between 1 and 400 then raise exception 'Check inquiry fields';end if;
 insert into sales_private.inbound_cases(org,request,source,payload,contact,deadlines,history)
 values(o,k,ch,d,c,array[sales_private.ib_due(o,now(),15),sales_private.ib_due(o,now(),30),sales_private.ib_due(o,now(),60)],jsonb_build_array(jsonb_build_object('at',now(),'event','Received via '||ch)))
 on conflict do nothing returning * into r;
 if found then perform sales_private.ib_notify(r,case when c is null then 'team' else 'manager' end,'New inbound inquiry');end if;
end $$;
create function sales_private.ib_native() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform sales_private.ib_add('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25',new.request,'Website',new.payload,new.contact);
 return new;
end $$;
create trigger inbound_native after insert on sales_private.website_inquiries for each row execute function sales_private.ib_native();
create function public.anka_web_intake(request_id uuid,inquiry jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare o constant uuid:='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'; addr text:=lower(trim(inquiry->>'email'));
begin
 if addr is null or length(addr)>254 or addr !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or coalesce(inquiry->>'fax','')<>'' then raise exception 'Invalid inquiry';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||'ib-web',0));
 if exists(select from sales_private.inbound_cases where org=o and request=request_id) then return true;end if;
 if (select count(*) from sales_private.inbound_cases where org=o and source='Website' and created_at>now()-interval '1 hour')>=80 then raise exception 'Retry later';end if;
 perform sales_private.ib_add(o,request_id,'Website',inquiry||jsonb_build_object('email',addr));
 return true;
end $$;
revoke all on function public.anka_web_intake(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.anka_web_intake(uuid,jsonb) to service_role;
create function public.sales_inbound(org_id uuid,cmd jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid:=org_id; actor uuid:=auth.uid(); perm text:=public.sales_role(o); boss boolean:=perm in ('manager','admin'); op text:=coalesce(cmd->>'op','list');
 k uuid:=(cmd->>'id')::uuid; r sales_private.inbound_cases; a uuid; d jsonb:=cmd->'payload'; rec public.sales_records; ids uuid[]; st text; sid uuid; note text:=left(trim(cmd->>'note'),1500); due timestamptz; tm uuid; output jsonb; ch text:=cmd->>'source';
begin
 if actor is null or coalesce(perm,'') not in ('admin','manager','rep') then raise insufficient_privilege;end if;
 if octet_length(cmd::text)>20000 then raise exception 'Request too large';end if;
 if op in ('hours','cost','assign','create','import') and not boss then raise insufficient_privilege;end if;
 if op='hours' then
 if not exists(select from pg_timezone_names where name=cmd->>'zone') then raise exception 'Use a valid time zone';end if;
 insert into sales_private.inbound_hours values(o,cmd->>'zone',(cmd->>'start')::int,(cmd->>'end')::int,(cmd->>'weekdays')::boolean)
 on conflict(org) do update set zone=excluded.zone,start_hour=excluded.start_hour,end_hour=excluded.end_hour,weekdays=excluded.weekdays;
 elsif op='cost' then
 insert into sales_private.inbound_cost values(o,left(trim(cmd->>'campaign'),120),(cmd->>'spend')::numeric)
 on conflict(org,campaign) do update set spend=excluded.spend;
 elsif op='import' then
 if ch='Email' then
 select jsonb_build_object('email',m.peer,'name',m.peer,'notes',left(m.subject,500)) into strict d from sales_private.agent_mail m join sales_private.agent_mailboxes b on b.id=m.mailbox_id where b.org_id=o and m.id=k and m.direction='in' and m.state='received' and b.actor_id=actor;
 elsif ch='Phone' then
 select jsonb_build_object('name',c.caller,'phone',c.caller,'notes','Inbound phone inquiry') into strict d from sales_private.incoming_calls c where c.org=o and c.id=k;
 else raise exception 'Unsupported source';end if;
 perform sales_private.ib_add(o,k,ch,d);
 elsif op='create' then
 if coalesce(trim(d->>'notes'),'')='' then raise exception 'Include inquiry details';end if;
 perform sales_private.ib_add(o,k,ch,d);
 elsif op in ('assign','update') then
 select * into strict r from sales_private.inbound_cases b where b.org=o and b.request=k and (boss or b.agent=actor) for update;
 if r.version is distinct from (cmd->>'version')::int then raise exception 'Inquiry changed. Refresh first.';end if;
 if r.stage in ('Won','Lost','Spam') then raise exception 'Already closed';end if;
 d:=r.payload;
 if op='assign' then
 a:=(cmd->>'agent')::uuid;
 if not exists(select from sales_private.ib_team(o) x where x.uid=a) then raise exception 'Choose an active assignee';end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text||'sales-b2b-intake',0));
 select array_agg(id) into ids from public.sales_records x where x.organization_id=o and x.kind='contact' and (x.id=r.contact or sales_private.sales_keys(x.details) && sales_private.sales_keys(d));
 if cardinality(ids)>1 then raise exception 'Multiple matches. Resolve duplicates in Contacts first.';end if;
 if sales_private.sales_stopped(o,ids[1],d,'email') or sales_private.sales_stopped(o,ids[1],d,'phone') then raise exception 'Check contact restrictions';end if;
 if ids is null then
 if exists(select from sales_private.prospects p where p.org_id=o and p.match_keys && sales_private.sales_keys(d)) then raise exception 'Match in prospect queue. Review before assignment.';end if;
 insert into public.sales_records(organization_id,kind,name,owner_id,visibility,details)
 values(o,'contact',left(d->>'name',300),a,'private',jsonb_build_object('source','Inbound · '||r.source,'email',d->>'email','phone',d->>'phone','website',d->>'website','company_name',d->>'company_name','notes',left(d->>'notes',2000),'inbound_request',k)) returning * into rec;
 else
 select * into strict rec from public.sales_records where id=ids[1] for update;
 if rec.archived or sales_private.sales_declined(rec.id) or sales_private.sales_stopped(o,rec.id,rec.details,'email') or sales_private.sales_stopped(o,rec.id,rec.details,'phone') then raise exception 'Restricted or archived contact. Review first.';end if;
 if rec.owner_id is distinct from a then
 if rec.owner_id is not null and (rec.details->>'inbound_request') is distinct from k::text then raise exception 'Existing contact has a different owner. Assign to that owner or review in Contacts.';end if;
 if exists(select from sales_private.inbound_cases b where b.contact=rec.id and b.request<>k and b.stage not in ('Lost','Won','Spam')) then raise exception 'Review other active inquiries for this contact';end if;
 update public.sales_records set owner_id=a where id=rec.id;
 end if;
 end if;
 
 r.contact:=rec.id;r.agent:=a;
 if r.stage='New' then r.stage:='Assigned';end if;
 if r.deal is not null then update public.sales_records set owner_id=a where id=r.deal and organization_id=o;end if;
 update public.sales_tasks set completed_at=now() where record_id=rec.id and completed_at is null and ((work_type='first' and rec.details->>'inbound_request'=k::text) or (title='Review inbound inquiry' and exists(select from sales_private.website_inquiries where request=k and contact=rec.id)));
 due:=coalesce(r.follow,r.deadlines[1]);
 perform sales_private.ib_notify(r,'agent','Inquiry assigned to you');
 else
 st:=cmd->>'stage';
 if st is null or st not in ('Assigned','Contacted','Qualified','Discovery','Proposal','Negotiation','Won','Lost','Nurturing','Spam','New') then raise exception 'Invalid stage';end if;
 if r.agent is null and st not in ('Spam','Lost','New') then raise exception 'Assign first';end if;
 if st='New' and r.agent is not null then raise exception 'Already assigned';end if;
 if st in ('Won','Spam','Lost') and not boss then raise exception 'Manager review required to close';end if;
 if st='Lost' and coalesce(note,'')='' then raise exception 'Enter the loss reason';end if;
 if st='Spam' and r.deal is not null then raise exception 'Close the existing deal as lost';end if;
 if st='Lost' then r.reason:=note;end if;
 if st not in ('Assigned','New','Spam','Lost') and r.responded is null then
 if coalesce(note,'')='' then raise exception 'Record how you responded first';end if;
 r.responded:=now();
 end if;
 if st in ('Qualified','Discovery','Negotiation','Proposal','Won') then r.qualified_at:=coalesce(r.qualified_at,now());end if;
 if not boss and (st in ('Negotiation','Proposal') or r.stage in ('Negotiation','Proposal')) then raise exception 'Manager review required for proposal and negotiation';end if;
 if r.responded is not null and st='Assigned' then raise exception 'Cannot undo a response';end if;
 r.amount:=coalesce(nullif(cmd->>'amount','')::numeric,r.amount);
 if r.contact is not null and not exists(select from public.sales_records where organization_id=o and id=r.contact and not archived and (boss or owner_id=actor)) then raise insufficient_privilege;end if;
 if r.deal is not null or r.qualified_at is not null then
 select s.id into strict sid from public.sales_stages s join public.sales_pipelines p on p.id=s.pipeline_id where p.organization_id=o and not s.retired and s.name=case when st in ('Discovery','Nurturing') then 'Qualified' when st='Assigned' then 'New' else st end order by p.name,s.position limit 1;
 if r.deal is null then
 insert into public.sales_records(organization_id,kind,name,owner_id,visibility,stage_id,details) values(o,'deal',left(coalesce(nullif(d->>'company_name',''),d->>'name')||' · '||r.source,300),r.agent,'private',sid,jsonb_build_object('amount',r.amount,'currency','USD','inbound_request',k,'source',r.source)) returning id into r.deal;
 insert into public.sales_relations(record_id,related_id,relation) values(r.deal,r.contact,'contact');
 else
 update public.sales_records set stage_id=sid,details=details||jsonb_build_object('amount',r.amount) where id=r.deal and organization_id=o and not archived and (boss or owner_id=actor);
 if not found then raise exception 'Review linked deal';end if;
 end if;
 end if;
 due:=nullif(cmd->>'due','')::timestamptz;
 if st in ('Won','Lost','Spam') then due:=null;
 update public.notifications set archived_at=now() where organization_id=o and entity_type='sales_inquiry' and entity_id=k;
 if o='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25' then update sales_private.website_inquiries set resolved_at=now(),resolved_by=actor where request=k;end if;
 elsif r.agent is not null then due:=coalesce(due,case when r.responded is null then r.deadlines[1] else now()+interval '1 day' end);end if;
 r.stage:=st;
 end if;
 if r.task is not null then update public.sales_tasks set completed_at=now() where id=r.task and completed_at is null;end if;
 r.task:=null;r.follow:=due;
 if due is not null and r.contact is not null and r.agent is not null then
 insert into public.sales_tasks(record_id,assignee_id,title,due_at,priority) values(r.contact,r.agent,'Inbound · '||r.source||' · '||r.stage,due,'High') returning id into r.task;
 end if;
 if r.contact is not null and r.agent is not null then
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details) values(gen_random_uuid(),r.contact,actor,'Note',now(),'Inbound · '||r.stage,jsonb_build_object('inquiry',k,'note',note));
 end if;
 update sales_private.inbound_cases set agent=r.agent,contact=r.contact,deal=r.deal,task=r.task,stage=r.stage,responded=r.responded,qualified_at=r.qualified_at,amount=r.amount,reason=r.reason,follow=r.follow,version=r.version+1,
 history=r.history||jsonb_build_array(jsonb_build_object('at',now(),'actor',actor,'event',case when op='assign' then 'Assigned' else r.stage end,'agent',r.agent,'note',note)) where org=o and request=k;
 elsif op<>'list' then raise exception 'Unknown operation';end if;
 select jsonb_build_object('manager',boss,'team',(select jsonb_agg(x) from sales_private.ib_team(o)x where boss or x.uid=actor),
 'hours',(select to_jsonb(h) from sales_private.inbound_hours h where h.org=o),
 'costs',(select jsonb_object_agg(c.campaign,c.spend) from sales_private.inbound_cost c where c.org=o and boss),
 'imports',case when boss then (select jsonb_agg(x) from (
 select m.id,'Email' as source,m.peer as label,m.occurred_at as stamp from sales_private.agent_mail m join sales_private.agent_mailboxes b on b.id=m.mailbox_id where b.org_id=o and b.actor_id=actor and m.direction='in' and m.state='received' and not exists(select from sales_private.inbound_cases i where i.org=o and i.request=m.id)
 union all select c.id,'Phone',c.caller,c.started from sales_private.incoming_calls c where c.org=o and not exists(select from sales_private.inbound_cases i where i.org=o and i.request=c.id) order by 4 desc limit 25) x) end,
 'rows',(select jsonb_agg(to_jsonb(b)||jsonb_build_object('minutes',round(extract(epoch from b.responded-b.created_at)/60,1)) order by b.created_at desc) from sales_private.inbound_cases b where b.org=o and (boss or (b.agent=actor and exists(select from public.sales_records cr where cr.id=b.contact and cr.owner_id=actor and not cr.archived and cr.organization_id=o))))) into output;
 return output;
end $$;
revoke all on function public.sales_inbound(uuid,jsonb) from public,anon;
grant execute on function public.sales_inbound(uuid,jsonb) to authenticated;
create function sales_private.ib_tick() returns void language plpgsql security definer set search_path='' as $$
declare r sales_private.inbound_cases; n int;
begin
 for r in select * from sales_private.inbound_cases where responded is null and stage not in ('Won','Lost','Spam') and level<3 and deadlines[level+1]<=now() for update skip locked loop
 n:=case when r.deadlines[3]<=now() then 3 when r.deadlines[2]<=now() then 2 else 1 end;
 perform sales_private.ib_notify(r,case when n=3 then 'owner' when n=2 then 'manager' when r.agent is null then 'team' else 'agent' end,'Unanswered inquiry · '||(array[15,30,60])[n]||' min');
 update sales_private.inbound_cases set level=n,history=history||jsonb_build_array(jsonb_build_object('at',now(),'event','Reminder · '||(array[15,30,60])[n]||' min')) where org=r.org and request=r.request;
 end loop;
end $$;
revoke all on function sales_private.ib_tick(),sales_private.ib_native(),sales_private.ib_add(uuid,uuid,text,jsonb,uuid),sales_private.ib_notify(sales_private.inbound_cases,text,text),sales_private.ib_team(uuid),sales_private.ib_due(uuid,timestamptz,int) from public,anon,authenticated;

-- Normalized adapters accept only service-side events after the channel token check.
create function public.anka_provider_intake(request_id uuid,channel text,inquiry jsonb) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if channel is null or channel not in ('Email','Phone','WhatsApp','Facebook','Instagram','LinkedIn','Referral') then raise exception 'Invalid provider';end if;
 perform sales_private.ib_add('8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25',request_id,channel,inquiry);
 return true;
end $$;
revoke all on function public.anka_provider_intake(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.anka_provider_intake(uuid,text,jsonb) to service_role;

select cron.schedule('sales-inbound-reminders','* * * * *','select sales_private.ib_tick()');

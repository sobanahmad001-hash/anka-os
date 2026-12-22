-- Private call state. Browser roles only receive scoped display fields.
create table sales_private.incoming_calls(
 id uuid primary key default gen_random_uuid(),
 org uuid not null, caller text, contact uuid, initial_owner uuid,
 control text not null unique, session_id text not null,
 started timestamptz not null default now(), owner_until timestamptz not null, ring_until timestamptz not null,
 declined uuid[] not null default '{}', picked uuid, claim uuid, expires timestamptz,
 device text, connected timestamptz, ended timestamptz, greeting timestamptz, recording timestamptz,
 media uuid, reviewed_by uuid, reviewed_at timestamptz, callback_task uuid,
 caller_cost numeric, device_cost numeric
);
create index incoming_calls_recent on sales_private.incoming_calls(org,started desc);
alter table sales_private.incoming_calls enable row level security;
revoke all on sales_private.incoming_calls from public,anon,authenticated,anka_sales_only;
create table sales_private.incoming_presence(
 org uuid not null, agent uuid not null, seen timestamptz not null default now(),primary key(org,agent)
);
alter table sales_private.incoming_presence enable row level security;
revoke all on sales_private.incoming_presence from public,anon,authenticated,anka_sales_only;

create function sales_private.incoming_offer(c sales_private.incoming_calls,who uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select c.ended is null and c.greeting is null and c.picked is null and now()<c.ring_until
 and not (who=any(c.declined)) and sales_private.voice_allowed(c.org,who)
 and (now()>=c.owner_until or who=c.initial_owner)
 and (c.contact is not null or sales_private.callhippo_role(c.org,who) in ('manager','admin'))
 and not exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 and not exists(select from sales_private.incoming_calls where picked=who and ended is null and started>now()-interval '4 hours')
$$;

create function public.sales_inbound_desk(company uuid,action text default 'poll',target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 who uuid=auth.uid(); lvl text=public.sales_role(company); manager boolean=lvl in ('manager','admin');
 c sales_private.incoming_calls; result jsonb; recent jsonb; info jsonb;
begin
 if who is null or coalesce(lvl,'') not in ('admin','manager','rep') or auth.jwt()->>'client_id' is not null
 or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or sales_private.callhippo_role(company,who) is distinct from lvl or not sales_private.voice_allowed(company,who)
 then raise insufficient_privilege; end if;
 if action='poll' then
  insert into sales_private.incoming_presence(org,agent) values(company,who)
  on conflict(org,agent) do update set seen=now() where sales_private.incoming_presence.seen<now()-interval '9 seconds';
 elsif action='decline' then
  update sales_private.incoming_calls i set declined=array_append(i.declined,who),
    owner_until=case when i.initial_owner=who then now() else i.owner_until end
   where i.id=target and i.org=company and sales_private.incoming_offer(i,who);
 elsif action='review' then
  update sales_private.incoming_calls i set reviewed_by=who,reviewed_at=now() where i.org=company
   and i.id=target and i.ended is not null and i.reviewed_at is null and (manager or exists(
   select from public.sales_records r where r.id=i.contact and r.organization_id=company and r.owner_id=who and not r.archived));
 elsif action<>'history' then raise insufficient_privilege;
 end if;
 if action in ('history','review') then
  select coalesce(jsonb_agg(x.item order by x.started desc),'[]') into recent from (
   select i.started,jsonb_build_object('id',i.id,'caller',i.caller,'name',r.name,'contact',r.id,'at',i.started,
    'answered',i.connected is not null,'voicemail',i.media is not null,'reviewed',i.reviewed_at is not null,
    'review',i.connected is null or r.id is null or r.owner_id is null,'task',i.callback_task is not null) item
   from sales_private.incoming_calls i left join public.sales_records r on r.id=i.contact and r.organization_id=company and not r.archived
   where i.org=company and i.ended is not null and (manager or r.owner_id=who)
   order by (i.reviewed_at is null and (i.connected is null or r.id is null or r.owner_id is null)) desc,i.started desc limit 100
  ) x;
  return jsonb_build_object('items',recent,'manager',manager);
 end if;
 select i.* into c from sales_private.incoming_calls i where i.org=company and i.started>now()-interval '2 minutes'
  and sales_private.incoming_offer(i,who) order by i.started limit 1;
 if not found then return '{}'::jsonb; end if;
 if exists(select from public.sales_records r where r.id=c.contact and r.organization_id=company and not r.archived and (manager or r.owner_id=who)) then
  select jsonb_build_object('name',r.name,'contact',r.id,'company',r.details->>'company_name',
   'promise',(select jsonb_build_object('title',t.title,'due',t.due_at) from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id
    where t.record_id=r.id and t.completed_at is null and (t.work_type='promise' or
    (t.work_type='task' and sales_private.sales_category(sales_private.business_outcome(a.details))='promise')) order by t.due_at limit 1),
   'last',(select jsonb_build_object('at',a.occurred_at,'outcome',sales_private.business_outcome(a.details),
   'notes',left(coalesce(a.details->>'rep_notes',a.summary),240)) from public.sales_activities a where a.record_id=r.id
   and a.kind='Call' order by a.occurred_at desc limit 1)) into info from public.sales_records r where r.id=c.contact;
 end if;
 result=jsonb_build_object('id',c.id,'caller',case when manager or info is not null then c.caller end,
  'known',c.contact is not null,'until',c.ring_until)||coalesce(info,'{}');
 return jsonb_build_object('offer',result);
end $$;
revoke all on function public.sales_inbound_desk(uuid,text,uuid) from public,anon;
grant execute on function public.sales_inbound_desk(uuid,text,uuid) to authenticated,anka_sales_only;

create function sales_private.incoming_log(c sales_private.incoming_calls)
returns void language plpgsql security definer set search_path='' as $$
declare r public.sales_records; task_id uuid; status text;
begin
 select * into r from public.sales_records where id=c.contact and organization_id=c.org and not archived and kind='contact';
 if not found then return;end if;
 status=case when c.connected is not null then 'Answered' when c.media is not null then 'Voicemail received' else 'Missed call' end;
 insert into public.sales_activities(id,record_id,kind,author_id,occurred_at,summary,details)
 values(c.id,r.id,'Call',case when c.connected is not null then c.picked else r.owner_id end,c.started,'Telnyx · '||status,
 jsonb_build_object('source','Telnyx','direction','incoming','outcome',status,'duration_seconds',
 greatest(0,round(extract(epoch from c.ended-c.connected))::int)))
 on conflict(id) do update set summary=excluded.summary,details=public.sales_activities.details||excluded.details
 where not (public.sales_activities.details?'rep_outcome');
 if c.connected is null and c.callback_task is null and r.owner_id is not null
 and sales_private.voice_allowed(c.org,r.owner_id) and not sales_private.sales_declined(r.id)
 and not sales_private.sales_stopped(c.org,r.id,r.details,'phone') then
  perform pg_advisory_xact_lock(hashtextextended('missed:'||r.id,0));
  select id into task_id from public.sales_tasks where record_id=r.id and assignee_id=r.owner_id and completed_at is null
    and title='Review missed inbound call' order by due_at limit 1;
  if task_id is null then
   begin
    insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at,priority,work_type)
    values(r.id,c.id,r.owner_id,'Review missed inbound call',now(),'High','retry') returning id into task_id;
   exception when raise_exception then
    -- A concurrent preference or eligibility change must not lose the missed call.
    task_id=null;
   end;
  end if;
  update sales_private.incoming_calls set callback_task=task_id where id=c.id;
 end if;
end $$;
revoke all on function sales_private.incoming_log(sales_private.incoming_calls) from public;
revoke all on function sales_private.incoming_offer(sales_private.incoming_calls,uuid) from public;

create function public.sales_inbound_service(op text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c sales_private.incoming_calls; company uuid=(p->>'company')::uuid; who uuid=(p->>'agent')::uuid;
 aid uuid=(p->>'id')::uuid; ticket uuid=(p->>'claim')::uuid; ctl text=p->>'control'; peer text;
 match_count int; rec uuid; owner_id uuid; delay interval=interval '0 seconds'; was_device boolean=false;
begin
 if op='begin' then
  if nullif(ctl,'') is null or nullif(p->>'session','') is null or not exists(select from sales_private.voice_route where org=company and enabled)
  then return null;end if;
  peer=sales_private.call_number(p->>'caller');
  select count(*), (array_agg(r.id))[1], (array_agg(r.owner_id))[1] into match_count,rec,owner_id
   from public.sales_records r where r.organization_id=company and r.kind='contact' and not r.archived
    and sales_private.call_number(r.details->>'phone')=peer;
  if match_count<>1 then rec=null;owner_id=null;end if;
  if owner_id is not null and sales_private.voice_allowed(company,owner_id)
   and exists(select from sales_private.incoming_presence where org=company and agent=owner_id and seen>now()-interval '24 seconds')
   and not exists(select from sales_private.voice_attempt where agent=owner_id and stopped is null and started>now()-interval '4 hours')
   and not exists(select from sales_private.incoming_calls where picked=owner_id and ended is null and started>now()-interval '4 hours')
   then delay=interval '20 seconds';end if;
  insert into sales_private.incoming_calls(org,caller,contact,initial_owner,control,session_id,owner_until,ring_until)
   values(company,peer,rec,owner_id,ctl,p->>'session',now()+delay,now()+delay+interval '18 seconds')
   on conflict(control) do nothing returning * into c;
  if not found then return null;end if;
  return to_jsonb(c);
 end if;
 if op='claim' then perform pg_advisory_xact_lock(hashtextextended('sales-voice:'||who,0));end if;
 if aid is not null then
  select * into c from sales_private.incoming_calls where id=aid and org=company for update;
 else
  select * into c from sales_private.incoming_calls where control=ctl and org=company for update;
 end if;
 if not found then return null;end if;
 if op='media' then
  if sales_private.voice_allowed(company,who) and (sales_private.callhippo_role(company,who) in ('manager','admin') or exists(
   select from public.sales_records r where r.id=c.contact and r.organization_id=company and r.owner_id=who and not r.archived))
   then return to_jsonb(c.media);end if;
  return null;
 end if;
 if op='cost' then
  if ctl=c.control then update sales_private.incoming_calls set caller_cost=(p->>'usd')::numeric where id=c.id;
  elsif ctl=c.device then update sales_private.incoming_calls set device_cost=(p->>'usd')::numeric where id=c.id;end if;
  return null;
 end if;
 if op='saved' and ctl=c.control and c.recording is not null and p->>'media' is not null then
  update sales_private.incoming_calls set media=(p->>'media')::uuid,ended=coalesce(ended,now()) where id=c.id returning * into c;
  perform sales_private.incoming_log(c);return to_jsonb(c);
 end if;
 if c.ended is not null then return null;end if;
 if op='claim' then
  if ticket is null or sales_private.incoming_offer(c,who) is not true then return null;end if;
  update sales_private.incoming_calls set picked=who,claim=ticket,expires=now()+interval '17 seconds' where id=c.id returning * into c;
 elsif op in ('reserve','attached','cancel','status') then
  if who is null or c.picked is distinct from who or ticket is distinct from c.claim then return null;end if;
  if op='cancel' then
   if c.connected is null then
    update sales_private.incoming_calls set picked=null,claim=null,expires=null,device=null,declined=array_append(declined,who),owner_until=now() where id=c.id;
    return jsonb_build_object('device',c.device);
   end if;
   update sales_private.incoming_calls set ended=now() where id=c.id returning * into c;
   perform sales_private.incoming_log(c);
  elsif not sales_private.voice_allowed(company,who) then return null;
  elsif op in ('reserve','attached') then
   if c.connected is null and c.expires<=now() then return null;end if;
   if op='attached' then
    if c.device is not null and c.device<>ctl then return null;end if;
    update sales_private.incoming_calls set device=ctl where id=c.id returning * into c;
   end if;
  end if;
 elsif op='check_prompt' then
  if c.greeting is null or c.recording is not null then return null;end if;
 elsif op='abandon' then
  if c.connected is not null or c.picked is not null or c.recording is not null then return null;end if;
  update sales_private.incoming_calls set ended=now() where id=c.id returning * into c;
  perform sales_private.incoming_log(c);
 elsif op='tick' then
  if c.connected is not null or c.greeting is not null then return null;end if;
  if c.picked is not null and c.expires<=now() then
   update sales_private.incoming_calls set picked=null,claim=null,expires=null,device=null,declined=array_append(declined,picked),owner_until=now()
    where id=c.id returning * into c;
  end if;
  if c.picked is null and now()>=c.ring_until then
   update sales_private.incoming_calls set greeting=now() where id=c.id returning * into c;
  end if;
 elsif op='record' then
  if c.greeting is null or c.recording is not null or c.control<>ctl then return null;end if;
  update sales_private.incoming_calls set recording=now() where id=c.id returning * into c;
 elsif op in ('hangup','connected') then
  if ticket is not null then
   if ticket is distinct from c.claim or (c.device is not null and c.device<>ctl) then return null;end if;
   was_device=true;
  elsif ctl is distinct from c.control then return null;end if;
  if op='connected' then
   if c.claim is null or c.greeting is not null then return null;end if;
   update sales_private.incoming_calls set connected=coalesce(connected,now()),device=case when was_device then ctl else device end where id=c.id returning * into c;
  elsif was_device and c.connected is null then
   update sales_private.incoming_calls set picked=null,claim=null,expires=null,device=null,declined=array_append(declined,picked),owner_until=now() where id=c.id;
   return null;
  else
   update sales_private.incoming_calls set ended=now() where id=c.id returning * into c;
   perform sales_private.incoming_log(c);
  end if;
 else raise insufficient_privilege;
 end if;
 return to_jsonb(c);
end $$;
revoke all on function public.sales_inbound_service(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_inbound_service(text,jsonb) to service_role;

-- One-use, short-lived control plane tickets. Only the database operator can issue these.
create table sales_private.incoming_setup(ticket uuid primary key,mode text not null check(mode in ('inspect','activate')),issued timestamptz default now());
alter table sales_private.incoming_setup enable row level security;
revoke all on sales_private.incoming_setup from public,anon,authenticated,anka_sales_only,service_role;
create function public.sales_incoming_ticket(token uuid)
returns text language sql security definer set search_path='' as $$
 delete from sales_private.incoming_setup where ticket=token and issued>now()-interval '60 seconds' returning mode
$$;
revoke all on function public.sales_incoming_ticket(uuid) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_incoming_ticket(uuid) to service_role;

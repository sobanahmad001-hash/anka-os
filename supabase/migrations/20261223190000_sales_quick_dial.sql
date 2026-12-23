-- Numbers are never contact IDs. The browser gets an opaque, short-lived target
-- only on an explicit Call. Keep the existing Telnyx device, cost and event path.
create table sales_private.quick_targets (
 id uuid primary key default gen_random_uuid(), org uuid not null references sales_private.voice_route(org),
 agent uuid not null, phone text not null check(phone ~ '^[+]1[2-9][0-9]{2}[2-9][0-9]{6}$'),
 expires timestamptz not null default clock_timestamp()+interval '3 minutes',
 outcome text, notes text, linked uuid, failed boolean not null default false
);
alter table sales_private.quick_targets enable row level security;
revoke all on sales_private.quick_targets from public,anon,authenticated,anka_sales_only;
create index quick_expiry on sales_private.quick_targets(expires);
alter table sales_private.voice_attempt alter column contact drop not null,
 add column quick_id uuid unique references sales_private.quick_targets(id),
 add constraint voice_one_target check(num_nonnulls(contact,quick_id)=1);

create function sales_private.quick_access(o uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and auth.jwt()->>'client_id' is null
 and coalesce(auth.jwt()->>'role','') in ('authenticated','anka_sales_only')
 and coalesce(public.sales_role(o),'') in ('rep','manager','admin')
 and sales_private.callhippo_role(o,auth.uid())=public.sales_role(o)
 and sales_private.voice_allowed(o,auth.uid())
$$;

-- Same result for a restricted, shared, inactive, archived or out-of-scope number.
-- Include secondary numbers and the private prospect pool, even on an empty Inbox.
create function sales_private.quick_match(o uuid, num text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ids uuid[]; r public.sales_records; blocked constant jsonb='{"blocked":true}';
begin
 if num is null or num !~ '^[+]1[2-9][0-9]{2}[2-9][0-9]{6}$'
 or sales_private.sales_stopped(o,null,jsonb_build_object('phone',num),'phone') then return blocked;end if;
 select array_agg(t.id) into ids from (
  select c.id from public.sales_records c where c.organization_id=o and c.kind='contact'
  and exists(select from unnest(array[c.details->>'phone',c.details->>'main_phone',c.details->>'direct_phone']) p
   where regexp_replace(p,'[^0-9]','','g') in (right(num,10),substr(num,2),'00'||substr(num,2))
     or sales_private.call_number(p)=num) limit 2
 ) t;
 if cardinality(ids)>1 then return blocked;end if;
 if ids is null then
  if exists(select from sales_private.prospects p where p.org_id=o and p.match_keys&&array['p:'||num])
    or sales_private.customer_match(o,jsonb_build_object('phone',num)) then return blocked;end if;
  return jsonb_build_object('number',num);
 end if;
 select * into r from public.sales_records where id=ids[1] and organization_id=o and not archived;
 if not found or (r.owner_id is distinct from auth.uid() and public.sales_role(o)='rep')
 or exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null)
 or sales_private.sales_declined(r.id) or sales_private.sales_stopped(o,r.id,r.details,'phone')
 then return blocked;end if;
 begin
  if public.sales_checked_phone(r.id) is distinct from num then return blocked;end if;
 exception when raise_exception then return blocked;end;
 return jsonb_build_object('number',num,'contact',r.id,'name',r.name,'company',r.details->>'company_name');
end $$;
revoke all on function sales_private.quick_match(uuid,text),sales_private.quick_access(uuid) from public,anon,authenticated,anka_sales_only;

create function public.sales_quick_dial(company uuid, phone text, prepare_call boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; ticket uuid;
begin
 if sales_private.quick_access(company) is not true then raise insufficient_privilege;end if;
 result=sales_private.quick_match(company,phone);
 if prepare_call and result ? 'number' and not result ? 'contact' then
  delete from sales_private.quick_targets t where t.expires<now() and t.org=company
   and not exists(select from sales_private.voice_attempt v where v.quick_id=t.id);
  insert into sales_private.quick_targets(org,agent,phone) values(company,auth.uid(),phone) returning id into ticket;
  result=result||jsonb_build_object('ticket',ticket);
 end if;
 return result;
end $$;

do $$begin
 if (select md5(prosrc) from pg_proc where oid='public.sales_voice_route(uuid,uuid)'::regprocedure)<>'d290b88016d5b8d36eb0164a24c628a5'
 then raise exception 'Review sales_voice_route changes';end if;
end $$;
-- The existing Edge function calls this route for token, reserve, dial and transcript.
create or replace function public.sales_voice_route(company uuid,target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); level_name text; dest text; t sales_private.quick_targets;
begin
 if actor is null or auth.jwt()->>'client_id' is not null
    or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only')
    or not sales_private.voice_allowed(company,actor) then return null; end if;
 level_name=public.sales_role(company);
 if coalesce(level_name,'') not in ('rep','manager','admin') then return null; end if;
 if target is not null then
  select * into t from sales_private.quick_targets where id=target;
  if found then
   if t.org<>company or t.agent<>actor or sales_private.quick_access(company) is not true
    or (t.expires<=clock_timestamp() and not exists(select from sales_private.voice_attempt v
      where v.quick_id=t.id and v.dialed is not null and v.stopped is null and v.started>now()-interval '4 hours'))
    or sales_private.quick_match(company,t.phone) is distinct from jsonb_build_object('number',t.phone)
   then return null;end if;
   dest=t.phone;
  else
   if not exists(select 1 from public.sales_records r
    where r.organization_id=company and r.id=target and r.kind='contact' and not r.archived
     and (r.owner_id=actor or level_name in ('manager','admin'))) then return null; end if;
   dest=public.sales_checked_phone(target);
   if dest is null or dest !~ '^[+]1[2-9][0-9]{2}[2-9][0-9]{6}$' then raise exception 'Requires a US number'; end if;
  end if;
 end if;
 return jsonb_build_object('provider','Telnyx','destination',dest);
end $$;

-- Keep unrelated behavior intact. Stop if the base definition has drifted.
do $$begin if (select md5(prosrc) from pg_proc where oid='public.sales_voice_service(text,jsonb)'::regprocedure)<>'20c3fd7aafb8850e899d9882c641b88e' then raise exception 'Review sales_voice_service changes';end if;end $$;
create or replace function public.sales_voice_service(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v sales_private.voice_attempt; aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid;
 leg text=p->>'leg'; ctl text=p->>'control'; event text=p->>'event'; ts timestamptz=(p->>'time')::timestamptz; seconds int; status text;
begin
 if op='reserve' then
 perform pg_advisory_xact_lock(hashtextextended('sales-voice:'||who,0));
 if exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 then raise exception 'Call already open';end if;
 insert into sales_private.voice_attempt(id,org,agent,contact,destination,quick_id)
 select aid,r.org,who,case when t.id is null then (p->>'target')::uuid end,p->>'destination',t.id
 from sales_private.voice_route r left join sales_private.quick_targets t on t.id=(p->>'target')::uuid
 where r.org=(p->>'company')::uuid and sales_private.voice_allowed(r.org,who)
 and (t.id is null or (t.org=r.org and t.agent=who and t.phone=p->>'destination' and t.expires>clock_timestamp()));
 if not found then return null;end if;
 end if;
 select * into v from sales_private.voice_attempt where id=aid for update;
 if not found then return null;end if;
 if op='media' then return to_jsonb(v.media);end if;
 if op in ('dial','stop','status') then
 if who is distinct from v.agent then return null; end if;
 if op='stop' then v.stopped=coalesce(v.stopped,now());end if;
 if op='dial' then
 if v.stopped is not null or v.dialed is not null or v.started<now()-interval '90 seconds' or v.agent_leg is null
 or coalesce(v.contact,v.quick_id) is distinct from (p->>'target')::uuid or v.destination is distinct from p->>'destination' then return null;end if;
 select recording into v.recording from sales_private.voice_route where org=v.org and sales_private.voice_allowed(org,who);
 if not found then return null;end if;
 v.dialed=now();
 if v.contact is not null then
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 values(aid,v.contact,who,'Call',now(),'Telnyx · dialing',jsonb_build_object('source','Telnyx','direction','outgoing','outcome','dialing','duration_seconds',0));
 end if;
 end if;
 elsif op='event' then
 if ctl is null or ts is null or leg is null or leg not in ('agent','customer') then return null;end if;
 if leg='agent' then
 if coalesce(v.agent_leg,ctl)<>ctl then return null;end if;
 v.agent_leg=ctl;
 if event='call.hangup' then v.stopped=coalesce(v.stopped,ts);end if;
 if event='call.cost' then v.agent_cost=(p->>'usd')::numeric;end if;
 else
 if v.dialed is null or coalesce(v.customer_leg,ctl)<>ctl then return null;end if;
 v.customer_leg=ctl;
 if event='call.cost' then v.customer_cost=(p->>'usd')::numeric;end if;
 if event='call.answered' then v.answered=coalesce(v.answered,ts);end if;
 if event='call.hangup' then v.finished=coalesce(v.finished,ts);v.stopped=coalesce(v.stopped,ts);end if;
 if event='call.recording.saved' and v.recording then
 v.media=(p->>'media')::uuid;
 if v.media is not null then
 insert into public.sales_call_recordings(activity_id,media_url) values(aid,'telnyx:'||aid) on conflict do nothing;
 end if;
 end if;
 end if;
 elsif op='failed' then v.stopped=now();v.finished=now();
 update sales_private.quick_targets set failed=true where id=v.quick_id;
 elsif op<>'reserve' then raise exception 'Invalid operation';end if;
 if v.contact is not null and v.dialed is not null and op in ('failed','event') then
 seconds=greatest(0,round(extract(epoch from v.finished-v.answered))::int);
 status=case when op='failed' then 'failed' when v.finished is null then case when v.answered is null then 'dialing' else 'connected' end
 when v.answered is null then 'unanswered' else 'completed' end;
 update public.sales_activities set summary='Telnyx · '||status||case when seconds>0 then ' · '||seconds||'s' else '' end,
 details=details||jsonb_build_object('duration_seconds',seconds,'outcome',status) where id=aid;
 end if;
 update sales_private.voice_attempt set agent_leg=v.agent_leg,customer_leg=v.customer_leg,answered=v.answered,finished=v.finished,stopped=v.stopped,
 agent_cost=v.agent_cost,customer_cost=v.customer_cost,recording=v.recording,media=v.media,dialed=v.dialed where id=aid;
 return to_jsonb(v);
end $$;

-- Keep unrelated behavior intact. Stop if the base definition has drifted.
do $$begin if (select md5(prosrc) from pg_proc where oid='public.sales_call_capture(text,jsonb)'::regprocedure)<>'88270e496e4cbcd7c3034c95abf5e1e3' then raise exception 'Review sales_call_capture changes';end if;end $$;
create or replace function public.sales_call_capture(op text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid; company uuid=(p->>'company')::uuid;
 inbound boolean=coalesce((p->>'incoming')::boolean,false);
 v sales_private.voice_attempt; i sales_private.incoming_calls; s sales_private.call_reviews;
 stamp timestamptz; finish timestamptz; control_id text; rec uuid;
begin
 if op='line' then
  select * into s from sales_private.call_reviews where ctl=p->>'control' for update;
  stamp=(p->>'time')::timestamptz;
  if not found or stamp is null or stamp<s.consent_at or stamp>=s.stopped or stamp>now()+interval '1 minute' then return null;end if;
  if s.incoming then select ended into finish from sales_private.incoming_calls where id=s.id;
  else select least(stopped,finished) into finish from sales_private.voice_attempt where id=s.id;end if;
  if stamp>finish+interval '15 seconds' then return null;end if;
  insert into sales_private.call_segments values(s.id,(p->>'event_id')::uuid,stamp,p->>'track',p->>'line') on conflict do nothing;
  if found then
   update sales_private.call_reviews set last_line=clock_timestamp(),partial=partial or state in ('taken','running','ready') where id=s.id;
  end if;
  return '{}'::jsonb;
 end if;
 if who is null or company is null or aid is null then return null;end if;
 if op='start' then
  if p->'consent' is distinct from 'true'::jsonb or not sales_private.voice_allowed(company,who) then return null;end if;
  if inbound then
   select * into i from sales_private.incoming_calls where id=aid and org=company and picked=who
    and claim=(p->>'claim')::uuid and connected is not null and ended is null and greeting is null and recording is null for update;
   if not found then return null;end if;
   control_id=i.control;rec=i.contact;
  else
   select * into v from sales_private.voice_attempt where id=aid and org=company and agent=who and coalesce(contact,quick_id)=(p->>'target')::uuid
    and answered is not null and stopped is null and finished is null and not recording and transcript_consent is null for update;
   if not found or (v.quick_id is null and not exists(select from public.sales_records r where r.id=v.contact and r.organization_id=company and r.kind='contact'
     and not r.archived and (r.owner_id=who or sales_private.callhippo_role(company,who) in ('manager','admin')))) then return null;end if;
   control_id=v.customer_leg;rec=v.contact;
  end if;
  if control_id is null then return null;end if;
  insert into sales_private.call_reviews(id,org,operator_id,contact,incoming,ctl,ai_consent)
   values(aid,company,who,rec,inbound,control_id,coalesce(p->'review'='true'::jsonb,false)) on conflict do nothing;
 end if;
 select * into s from sales_private.call_reviews where id=aid and org=company and operator_id=who and incoming=inbound for update;
 if not found then return null;end if;
 if op='stop' then
  update sales_private.call_reviews set stopped=coalesce(stopped,clock_timestamp()),partial=true where id=aid;
 elsif op='confirmed' then
  if s.stopped is not null or s.command is distinct from (p->>'command')::uuid then return null;end if;
  update sales_private.call_reviews set confirmed=true where id=aid;
 elsif op<>'start' or s.stopped is not null or s.ctl is distinct from control_id then return null;
 end if;
 return jsonb_build_object('command',s.command,'control',s.ctl,'confirmed',s.confirmed);
end $$;

-- Keep unrelated behavior intact. Stop if the base definition has drifted.
do $$begin if (select md5(prosrc) from pg_proc where oid='public.sales_call_reviews(uuid,uuid[],boolean)'::regprocedure)<>'421ee2db51d53e8c16df2eeac28eab31' then raise exception 'Review sales_call_reviews changes';end if;end $$;
create or replace function public.sales_call_reviews(company uuid, calls uuid[], speech boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare who uuid=auth.uid(); lvl text=public.sales_role(company); manager boolean=lvl in ('admin','manager');
begin
 if who is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or coalesce(lvl,'') not in ('admin','manager','rep') or sales_private.callhippo_role(company,who) is distinct from lvl
 or calls is null or cardinality(calls)>500 or (speech and cardinality(calls)<>1) then raise insufficient_privilege;end if;
 if cardinality(calls)=0 then
  if not manager then raise insufficient_privilege;end if;
  calls=array(select id from sales_private.call_reviews where org=company order by consent_at desc limit 50);
 end if;
 return (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'id',s.id,'at',s.consent_at,'contact',r.name,'incoming',s.incoming,
  'handler',case when manager then (select label from sales_private.ib_team(company) where uid=s.operator_id limit 1) end,
  'state',case when not s.confirmed then 'unconfirmed' when s.last_line is null then 'empty'
    when not s.ai_consent then 'text' else s.state end,
  'partial',s.partial,'result',case when manager then s.insight else s.insight-'coaching' end,
  'own',r.owner_id=who and s.operator_id=who,'dismissed',s.dismissed_at is not null,'task',s.task_id,
  'existing',exists(select from public.sales_tasks t where t.record_id=r.id and (t.activity_id=s.id or
   (t.completed_at is null and (t.work_type='promise')))),
  'lines',case when speech then (select jsonb_agg(jsonb_build_object('text',line,'at',spoken_at,'track',track) order by spoken_at,event_id)
   from sales_private.call_segments where review_id=s.id) end
 )) order by s.consent_at desc),'[]'::jsonb)
 from sales_private.call_reviews s left join public.sales_records r on r.id=s.contact and r.organization_id=s.org and not r.archived and r.kind='contact'
 where s.id=any(calls) and s.org=company and (s.contact is null or r.id is not null)
 and (manager or (s.operator_id=who and (r.owner_id=who or
  (s.contact is null and not s.incoming and exists(select from sales_private.voice_attempt v
    where v.id=s.id and v.org=company and v.agent=who and v.quick_id is not null))))));
end $$;

-- A personal, bounded history. No device IDs, control tokens or other agents' numbers.
create function public.sales_quick_history(company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if sales_private.quick_access(company) is not true then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(x order by x.dialed desc),'[]'::jsonb) from (
  select v.id,v.dialed,t.phone,t.outcome,t.notes,t.linked is not null as linked,
   case when t.failed then 'Failed' when v.stopped is null and v.finished is null then 'Unconfirmed'
        when v.answered is not null then 'Answered' when v.finished is null then 'Ended' else 'Unanswered' end as status,
   greatest(0,round(extract(epoch from coalesce(v.finished,v.stopped)-v.answered))::int) as seconds
  from sales_private.voice_attempt v join sales_private.quick_targets t on t.id=v.quick_id
  where v.org=company and v.agent=auth.uid() and v.dialed is not null order by v.dialed desc limit 25
 ) x);
end $$;

create function public.sales_quick_outcome(company uuid, attempt uuid, result text, note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare t sales_private.quick_targets;
begin
 if sales_private.quick_access(company) is not true or coalesce(result,'') not in
  ('Connected','No answer','Left voicemail','Busy','Wrong number','Do not call','Not interested','Gatekeeper')
  or length(note)>3000 then raise insufficient_privilege;end if;
 select q.* into t from sales_private.quick_targets q join sales_private.voice_attempt v on q.id=v.quick_id
 where v.id=attempt and v.org=company and v.agent=auth.uid() and v.dialed is not null and v.stopped is not null
 and q.linked is null for update of q;
 if not found then return false;end if;
 if t.outcome is not null then return t.outcome=result and t.notes is not distinct from trim(note);end if;
 if result in ('Do not call','Not interested') then
  insert into sales_private.sales_stops(contact,org,channel,keys,actor)
   values(t.id,company,'phone',array['p:'||t.phone],auth.uid()) on conflict do nothing;
 end if;
 update sales_private.quick_targets set outcome=result,notes=trim(note) where id=t.id;
 return true;
end $$;

-- Explicit Add contact only. The regular intake owns deduplication and assignment.
-- Link the caller's completed quick calls only, in the same transaction.
create function public.sales_quick_add(company uuid, phone text, person text, firm text)
returns uuid language plpgsql security definer set search_path='' as $$
declare cid uuid; a record;
begin
 if sales_private.quick_access(company) is not true then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(company::text||'sales-b2b-intake',0));
 if sales_private.quick_match(company,phone) is distinct from jsonb_build_object('number',phone) then return null;end if;
 cid=(public.sales_contact_intake(company,jsonb_build_array(jsonb_build_object(
  'name',person,'company',firm,'phone',phone,'source','Quick Dial')))->>'contact_id')::uuid;
 if cid is null then return null;end if;
 for a in select v.*,t.outcome,t.notes,t.failed from sales_private.voice_attempt v
  join sales_private.quick_targets t on t.id=v.quick_id
  where v.org=company and v.agent=auth.uid() and v.destination=sales_quick_add.phone and v.dialed is not null
    and v.stopped is not null and t.linked is null for update of t
 loop
  a.outcome=coalesce(a.outcome,case when a.failed then 'Failed' when a.answered is not null then 'Answered' else 'Ended' end);
  insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
  values(a.id,cid,auth.uid(),'Call',a.dialed,'Quick Dial · '||a.outcome,
   jsonb_build_object('source','Telnyx','direction','outgoing','rep_notes',a.notes,'outcome',a.outcome,
    'duration_seconds',greatest(0,round(extract(epoch from coalesce(a.finished,a.stopped)-a.answered))::int)));
  update sales_private.call_reviews set contact=cid where id=a.id and operator_id=auth.uid() and org=company and not incoming;
  update sales_private.quick_targets set linked=cid where id=a.quick_id;
 end loop;
 return cid;
end $$;
revoke all on function public.sales_quick_dial(uuid,text,boolean),public.sales_quick_history(uuid),
 public.sales_quick_outcome(uuid,uuid,text,text),public.sales_quick_add(uuid,text,text,text) from public,anon;
grant execute on function public.sales_quick_dial(uuid,text,boolean),public.sales_quick_history(uuid),
 public.sales_quick_outcome(uuid,uuid,text,text),public.sales_quick_add(uuid,text,text,text) to authenticated,anka_sales_only;

-- One renewable browser per agent. No login tokens, dial pad input or contact fields here.
create table sales_private.phone_sessions(
 agent uuid primary key, org uuid not null, device uuid not null, expires timestamptz not null,
 state text not null, quality text, last_fault text, fault_at timestamptz
);
alter table sales_private.phone_sessions enable row level security;
revoke all on sales_private.phone_sessions from public,anon,authenticated,anka_sales_only;
alter table sales_private.voice_attempt add column browser_sip int, add column customer_sip int,
 add column retry_of uuid unique references sales_private.voice_attempt(id);
create or replace function public.sales_phone_session(company uuid,device_id uuid,phase text,quality_hint text default null,fault text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare who uuid=auth.uid();
begin
 if who is null or device_id is null or auth.jwt()->>'client_id' is not null
 or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or public.sales_voice_route(company)->>'provider' is distinct from 'Telnyx' then return false;end if;
 if phase='release' then
 update sales_private.phone_sessions set expires=now(),state='Offline' where agent=who and org=company and device=device_id;
 return found;
 elsif phase='verify' then
 return exists(select from sales_private.phone_sessions where agent=who and org=company and device=device_id and expires>clock_timestamp());
 end if;
 if phase is null or phase not in ('Ready','On call','Connecting','Reconnecting','Check phone')
 or quality_hint not in ('Good','Poor','Unknown') or fault not in ('Network','Registration','Microphone','Invitation','Audio','Service','Call unconfirmed') then return false;end if;
 insert into sales_private.phone_sessions as s(agent,org,device,expires,state,quality,last_fault,fault_at)
 values(who,company,device_id,now()+interval '55 seconds',phase,quality_hint,fault,case when fault is not null then now() end)
 on conflict(agent) do update set org=excluded.org,device=excluded.device,expires=excluded.expires,state=excluded.state,
 quality=case when s.org=company then coalesce(excluded.quality,s.quality) else excluded.quality end,
 last_fault=case when s.org=company then coalesce(excluded.last_fault,s.last_fault) else excluded.last_fault end,
 fault_at=case when s.org=company then coalesce(excluded.fault_at,s.fault_at) else excluded.fault_at end
 where (s.device=device_id and s.org=company) or (s.expires<=clock_timestamp()
 and not exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 and not exists(select from sales_private.incoming_calls where picked=who and ended is null and started>now()-interval '4 hours' and (connected is not null or expires>now())));
 return found;
end $$;
revoke all on function public.sales_phone_session(uuid,uuid,text,text,text) from public,anon;
grant execute on function public.sales_phone_session(uuid,uuid,text,text,text) to authenticated,anka_sales_only;

create function public.sales_phone_team(company uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare lvl text=public.sales_role(company);
begin
 if auth.uid() is null or coalesce(lvl,'') not in ('admin','manager') or auth.jwt()->>'client_id' is not null
 or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or public.sales_voice_route(company)->>'provider' is distinct from 'Telnyx' then return null;end if;
 return (select coalesce(jsonb_agg(r order by r.label),'[]'::jsonb) from (
 select t.label,case when s.expires>now() then s.state else 'Offline' end as state,
 s.quality,case when s.fault_at>now()-interval '24 hours' then s.last_fault end as fault,
 count(v.id) as starts,count(v.dialed) as calls,count(v.answered) as answers,
 count(*) filter(where v.stopped is not null and v.dialed is null) as undialed,
 (array_agg(v.browser_sip order by v.started desc) filter(where v.browser_sip>=400))[1] as browser_code,
 (array_agg(v.customer_sip order by v.started desc) filter(where v.customer_sip>=400))[1] as customer_code,
 round(avg(extract(epoch from v.dialed-v.started)),1) as setup,
 round(sum(greatest(0,extract(epoch from coalesce(v.finished,v.stopped,now())-v.answered)))/60,1) as minutes,
 case when lvl='admin' then sum(coalesce(v.agent_cost,0)+coalesce(v.customer_cost,0)) end as usd,
 count(v.id) filter(where v.agent_cost is null or (v.dialed is not null and v.customer_cost is null)) as pending
 from sales_private.ib_team(company) t
 left join sales_private.phone_sessions s on s.agent=t.uid and s.org=company
 left join sales_private.voice_attempt v on v.org=company and v.agent=t.uid and v.started>now()-interval '24 hours'
 group by t.uid,t.label,s.agent
 ) r);
end $$;
revoke all on function public.sales_phone_team(uuid) from public,anon;
grant execute on function public.sales_phone_team(uuid) to authenticated,anka_sales_only;

-- Preserve the existing authorization, contact history and Quick Dial paths.
do $$begin if (select md5(prosrc) from pg_proc where oid='public.sales_voice_service(text,jsonb)'::regprocedure)<>'d30520fb8f87b7820de4eeb4b5c27a1a' then raise exception 'Review sales_voice_service changes';end if;end $$;
create or replace function public.sales_voice_service(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v sales_private.voice_attempt; aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid;
 leg text=p->>'leg'; ctl text=p->>'control'; event text=p->>'event'; ts timestamptz=(p->>'time')::timestamptz; seconds int; status text;
begin
 if op='reserve' then
 perform pg_advisory_xact_lock(hashtextextended('sales-voice:'||who,0));
 if p->>'device' is not null and not exists(select from sales_private.phone_sessions s
 where s.agent=who and s.org=(p->>'company')::uuid and s.device=(p->>'device')::uuid and s.expires>clock_timestamp()) then return null;end if;
 if p->>'retry_of' is not null and not exists(select from sales_private.voice_attempt a
 where a.id=(p->>'retry_of')::uuid and a.org=(p->>'company')::uuid and a.agent=who and a.retry_of is null
 and a.contact=(p->>'target')::uuid and a.destination=p->>'destination' and a.stopped>now()-interval '60 seconds'
 and a.browser_sip=480 and a.dialed is null and a.customer_leg is null and a.answered is null) then return null;end if;
 if exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 then raise exception 'Call already open';end if;
 insert into sales_private.voice_attempt(id,org,agent,contact,destination,quick_id,retry_of)
 select aid,r.org,who,case when t.id is null then (p->>'target')::uuid end,p->>'destination',t.id,(p->>'retry_of')::uuid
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
 if op='event' and event='call.hangup' and p->>'sip' ~ '^[1-6][0-9]{2}$' then
 if leg='agent' then v.browser_sip=coalesce(v.browser_sip,(p->>'sip')::int);
 else v.customer_sip=coalesce(v.customer_sip,(p->>'sip')::int);end if;
 end if;
 if v.contact is not null and v.dialed is not null and op in ('failed','event') then
 seconds=greatest(0,round(extract(epoch from v.finished-v.answered))::int);
 status=case when op='failed' then 'failed' when v.finished is null then case when v.answered is null then 'dialing' else 'connected' end
 when v.answered is null then 'unanswered' else 'completed' end;
 update public.sales_activities set summary='Telnyx · '||status||case when seconds>0 then ' · '||seconds||'s' else '' end,
 details=details||jsonb_build_object('duration_seconds',seconds,'outcome',status) where id=aid;
 end if;
 update sales_private.voice_attempt set browser_sip=v.browser_sip,customer_sip=v.customer_sip,agent_leg=v.agent_leg,customer_leg=v.customer_leg,answered=v.answered,finished=v.finished,stopped=v.stopped,
 agent_cost=v.agent_cost,customer_cost=v.customer_cost,recording=v.recording,media=v.media,dialed=v.dialed where id=aid;
 return to_jsonb(v);
end $$;
revoke all on function public.sales_voice_service(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_voice_service(text,jsonb) to service_role;

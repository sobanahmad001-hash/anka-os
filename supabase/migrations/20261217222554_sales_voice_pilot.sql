create table sales_private.voice_route(
 org uuid primary key, agent uuid unique not null, enabled boolean not null default false,
 recording boolean not null default false, changed_by uuid, changed_at timestamptz default now()
);
create table sales_private.voice_attempt(
 id uuid primary key, org uuid not null references sales_private.voice_route(org),
 agent uuid not null, contact uuid not null, destination text not null,
 started timestamptz not null default now(), stopped timestamptz, dialed timestamptz,
 answered timestamptz, finished timestamptz, agent_leg text unique, customer_leg text unique,
 agent_cost numeric, customer_cost numeric, recording boolean not null default false, media uuid
);
create index voice_month on sales_private.voice_attempt(org,started desc);
revoke all on sales_private.voice_route,sales_private.voice_attempt from public,anon,authenticated,anka_sales_only;

create function public.sales_voice_route(company uuid, target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare dest text;
begin
 if not exists(select from sales_private.voice_route where org=company and agent=auth.uid() and enabled)
 or public.sales_role(company) is distinct from 'rep' then return null; end if;
 if target is not null then
  if not exists(select from public.sales_records where organization_id=company and id=target and owner_id=auth.uid() and not archived) then return null; end if;
  dest=public.sales_checked_phone(target);
  if dest is null or dest !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then raise exception 'Requires a US number'; end if;
 end if;
 return jsonb_build_object('provider','Telnyx','destination',dest);
end $$;

create function public.sales_voice_owner(company uuid, record_calls boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settings sales_private.voice_route; stats jsonb; first_day timestamptz=date_trunc('month',now(),'UTC');
begin
 if public.has_organization_role(company,array['system_owner']) is not true then return null;end if;
 if record_calls is not null then
 update sales_private.voice_route set recording=record_calls,changed_by=auth.uid(),changed_at=now() where org=company;
 end if;
 select * into settings from sales_private.voice_route where org=company;
 if not found then return null;end if;
 select jsonb_build_object('usd',coalesce(sum(coalesce(agent_cost,0)+coalesce(customer_cost,0)),0),
 'attempts',count(*),'calls',count(dialed),'pending',count(*) filter(where agent_cost is null or (dialed is not null and customer_cost is null)),
 'recording',settings.recording,'enabled',settings.enabled,'recent',(
 select jsonb_agg(t) from (select started,agent_cost,customer_cost,dialed from sales_private.voice_attempt
 where org=company and started>=first_day order by started desc limit 30)t))
 into stats from sales_private.voice_attempt where org=company and started>=first_day;
 return stats;
end $$;

create function public.sales_voice_service(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v sales_private.voice_attempt; aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid;
 leg text=p->>'leg'; ctl text=p->>'control'; event text=p->>'event'; ts timestamptz=(p->>'time')::timestamptz; seconds int; status text;
begin
 if op='reserve' then
 perform pg_advisory_xact_lock(hashtextextended('sales-voice:'||who,0));
 if exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 then raise exception 'Call already open';end if;
 insert into sales_private.voice_attempt(id,org,agent,contact,destination)
 select aid,org,agent,(p->>'target')::uuid,p->>'destination' from sales_private.voice_route where org=(p->>'company')::uuid and agent=who and enabled;
 end if;
 select * into v from sales_private.voice_attempt where id=aid for update;
 if not found then return null;end if;
 if op='media' then return to_jsonb(v.media);end if;
 if op in ('dial','stop','status') then
 if who is distinct from v.agent then return null; end if;
 if op='stop' then v.stopped=coalesce(v.stopped,now());end if;
 if op='dial' then
 if v.stopped is not null or v.dialed is not null or v.started<now()-interval '90 seconds' or v.agent_leg is null
 or v.contact is distinct from (p->>'target')::uuid or v.destination is distinct from p->>'destination' then return null;end if;
 select recording into v.recording from sales_private.voice_route where org=v.org and agent=who and enabled;
 if not found then return null;end if;
 v.dialed=now();
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 values(aid,v.contact,who,'Call',now(),'Telnyx · dialing',jsonb_build_object('source','Telnyx','direction','outgoing','outcome','dialing','duration_seconds',0));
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
 elsif op<>'reserve' then raise exception 'Invalid operation';end if;
 if v.dialed is not null and op in ('failed','event') then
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
revoke all on function public.sales_voice_service(text,jsonb),public.sales_voice_route(uuid,uuid),public.sales_voice_owner(uuid,boolean) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_voice_service(text,jsonb) to service_role;
grant execute on function public.sales_voice_route(uuid,uuid),public.sales_voice_owner(uuid,boolean) to authenticated,anka_sales_only;
do $$
declare f regprocedure; body text;
begin
 for f in select oid::regprocedure from pg_proc where (pronamespace='public'::regnamespace and proname in ('sales_work_board','sales_save_call_outcome')) or (pronamespace='sales_private'::regnamespace and proname='sales_call_guard') loop
 body=pg_get_functiondef(f);
 body=replace(body,$a$a.details->>'source'='CallHippo'$a$,$a$a.details->>'source' in ('CallHippo','Telnyx')$a$);
 body=replace(body,$a$new.details->>'source' is distinct from 'CallHippo'$a$,$a$coalesce(new.details->>'source','') not in ('CallHippo','Telnyx')$a$);
 execute replace(body,'Choose your CallHippo call','Choose your provider call');
 end loop;
end $$;

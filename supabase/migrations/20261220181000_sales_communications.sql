-- Keep one billing and recording policy per organization. Each enabled rep
-- gets an isolated SIP identity. No new invitations or contact assignments.
create table sales_private.voice_endpoints(
 org uuid not null references sales_private.voice_route(org) on delete cascade,
 agent uuid not null,
 credential text unique,
 sip_user text unique,
 primary key(org,agent),
 check((credential is null)=(sip_user is null))
);
alter table sales_private.voice_endpoints enable row level security;
revoke all on sales_private.voice_endpoints from public,anon,authenticated,anka_sales_only;
insert into sales_private.voice_endpoints(org,agent) select org,agent from sales_private.voice_route;

create function sales_private.voice_allowed(company uuid,who uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from sales_private.voice_route v join sales_private.voice_endpoints e on e.org=v.org
 join sales_private.invitations i on i.user_id=e.agent and i.organization_id=e.org and i.access_level='rep'
 where v.org=company and e.agent=who and v.enabled)
$$;
revoke all on function sales_private.voice_allowed(uuid,uuid) from public,anon,authenticated,anka_sales_only;

create function public.sales_voice_endpoint(company uuid,who uuid,identity_id text default null,username text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not sales_private.voice_allowed(company,who) then return null; end if;
 if identity_id is not null and username is not null then
  -- Concurrent first logins must use the same winning identity.
  update sales_private.voice_endpoints set credential=identity_id,sip_user=username
   where org=company and agent=who and credential is null;
 end if;
 select jsonb_build_object('credential',e.credential,'username',e.sip_user,'pilot',v.agent=e.agent)
 into result from sales_private.voice_endpoints e join sales_private.voice_route v on v.org=e.org
 where e.org=company and e.agent=who;
 return result;
end $$;
revoke all on function public.sales_voice_endpoint(uuid,uuid,text,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_voice_endpoint(uuid,uuid,text,text) to service_role;

create or replace function public.sales_voice_route(company uuid, target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare dest text;
begin
 if not sales_private.voice_allowed(company,auth.uid())
 or public.sales_role(company) is distinct from 'rep' then return null; end if;
 if target is not null then
  if not exists(select from public.sales_records where organization_id=company and id=target and owner_id=auth.uid() and not archived) then return null; end if;
  dest=public.sales_checked_phone(target);
  if dest is null or dest !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then raise exception 'Requires a US number'; end if;
 end if;
 return jsonb_build_object('provider','Telnyx','destination',dest);
end $$;

create or replace function public.sales_voice_service(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v sales_private.voice_attempt; aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid;
 leg text=p->>'leg'; ctl text=p->>'control'; event text=p->>'event'; ts timestamptz=(p->>'time')::timestamptz; seconds int; status text;
begin
 if op='reserve' then
 perform pg_advisory_xact_lock(hashtextextended('sales-voice:'||who,0));
 if exists(select from sales_private.voice_attempt where agent=who and stopped is null and started>now()-interval '4 hours')
 then raise exception 'Call already open';end if;
 insert into sales_private.voice_attempt(id,org,agent,contact,destination)
 select aid,org,who,(p->>'target')::uuid,p->>'destination' from sales_private.voice_route where org=(p->>'company')::uuid and sales_private.voice_allowed(org,who);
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
 select recording into v.recording from sales_private.voice_route where org=v.org and sales_private.voice_allowed(org,who);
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
-- No route activation. Only an answered, unrecorded call can be transcribed.
alter table sales_private.voice_attempt
 add column transcript_consent timestamptz,
 add column transcript_stop timestamptz,
 add column transcript_command uuid,
 add column transcript_live boolean not null default false;

create table sales_private.voice_lines(
 attempt uuid not null references sales_private.voice_attempt(id) on delete cascade,
 event_id uuid not null,
 spoken_at timestamptz not null,
 track text not null check(track in ('inbound','outbound','unknown')),
 line text not null check(length(line) between 1 and 16000),
 primary key(attempt,event_id)
);
alter table sales_private.voice_lines enable row level security;
revoke all on sales_private.voice_lines from public,anon,authenticated,anka_sales_only;
create index voice_lines_time on sales_private.voice_lines(attempt,spoken_at,event_id);

create function public.sales_transcription_service(op text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v sales_private.voice_attempt;
 ts timestamptz;
begin
 select * into v from sales_private.voice_attempt where id=(p->>'id')::uuid for update;
 if not found or v.recording or v.answered is null or v.customer_leg is null then return null; end if;
 if op='line' then
  ts=(p->>'time')::timestamptz;
  if v.customer_leg is distinct from p->>'control' or v.transcript_consent is null
   or ts is null or ts<v.transcript_consent or ts>now()+interval '1 minute'
   or ts>=v.transcript_stop or ts>v.finished+interval '15 seconds'
   or ts>v.stopped+interval '15 seconds' then return null; end if;
  insert into sales_private.voice_lines(attempt,event_id,spoken_at,track,line)
   values(v.id,(p->>'event_id')::uuid,ts,p->>'track',p->>'line') on conflict do nothing;
  return '{}'::jsonb;
 end if;
 if v.agent is distinct from (p->>'agent')::uuid or v.contact is distinct from (p->>'target')::uuid
  or v.org is distinct from (p->>'company')::uuid or v.stopped is not null then return null; end if;
 if op='start' then
  if v.transcript_stop is not null or v.transcript_live or p->>'consent' is distinct from 'true'
   or not exists(select from public.sales_records where id=v.contact and organization_id=v.org
    and kind='contact' and owner_id=v.agent and not archived)
   or not sales_private.voice_allowed(v.org,v.agent)
   then return null; end if;
  update sales_private.voice_attempt set transcript_consent=coalesce(transcript_consent,clock_timestamp()),
   transcript_command=coalesce(transcript_command,gen_random_uuid()) where id=v.id returning * into v;
 elsif op='confirmed' and v.transcript_stop is null and v.transcript_command=(p->>'command')::uuid then
  update sales_private.voice_attempt set transcript_live=true where id=v.id;
 elsif op='stop' and v.transcript_consent is not null then
  update sales_private.voice_attempt set transcript_stop=coalesce(transcript_stop,clock_timestamp()),
   transcript_live=false where id=v.id;
 else return null; end if;
 return jsonb_build_object('control',v.customer_leg,'command',v.transcript_command);
end $$;
revoke all on function public.sales_transcription_service(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_transcription_service(text,jsonb) to service_role;

-- Return only the caller's private mailbox content. Managers see CRM summaries.
create function public.sales_communications(company uuid, target uuid default null,
 channel text default null, term text default '', page_no int default 0, activity uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid=auth.uid();
 access_name text=public.sales_role(company);
 manager boolean=access_name in ('admin','manager');
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only')
  or coalesce(access_name,'') not in ('admin','manager','rep') or coalesce(channel,'Call') not in ('Call','Email')
  or page_no is null or page_no not between 0 and 10000 then raise insufficient_privilege; end if;
 if activity is not null then
  if not exists(select from sales_private.voice_attempt v
   join public.sales_records r on r.id=v.contact and r.organization_id=v.org
   join public.sales_activities a on a.id=v.id and a.record_id=r.id and a.kind='Call'
   where v.id=activity and v.org=company and r.kind='contact' and not r.archived
   and (manager or (r.owner_id=actor and v.agent=actor))) then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('at',spoken_at,'track',track,'text',line)
    order by spoken_at,event_id),'[]') from sales_private.voice_lines where attempt=activity);
 end if;
 return (select coalesce(jsonb_agg(t order by t.at desc,t.id desc),'[]') from (
  select a.id,a.kind,a.occurred_at as "at",a.summary,
   a.details->>'direction' direction,a.details->>'rep_notes' notes,
   sales_private.business_outcome(a.details) outcome,
   r.id contact,r.name,r.details->>'company_name' company_name,
   m.subject,m.body,m.state,
   (v.transcript_consent is not null and (manager or v.agent=actor)) as transcript
  from public.sales_records r join public.sales_activities a on a.record_id=r.id
  left join sales_private.voice_attempt v on v.id=a.id and v.org=r.organization_id and v.contact=r.id
  left join sales_private.agent_mailboxes b on not manager and b.actor_id=actor and b.org_id=r.organization_id
  left join sales_private.agent_mail m on m.id=a.id and m.mailbox_id=b.id and m.contact_id=r.id and a.kind='Email'
  where r.organization_id=company and r.kind='contact' and not r.archived and (manager or r.owner_id=actor)
   and (target is null or r.id=target) and a.kind in ('Call','Email') and (channel is null or a.kind=channel)
   and strpos(lower(concat_ws(' ',r.name,r.details->>'company_name',r.details->>'company',m.subject)),lower(left(coalesce(term,''),100)))>0
  order by a.occurred_at desc,a.id desc limit 26 offset page_no*25
 ) t);
end $$;
revoke all on function public.sales_communications(uuid,uuid,text,text,int,uuid) from public,anon;
grant execute on function public.sales_communications(uuid,uuid,text,text,int,uuid) to authenticated,anka_sales_only;

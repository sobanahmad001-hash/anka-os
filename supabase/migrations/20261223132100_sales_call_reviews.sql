-- Text only. No backfill, contact creation, voice route change or recording activation.
alter table sales_private.voice_route add constraint sales_live_recording_off check (recording is false);

create table sales_private.call_reviews(
 id uuid primary key, org uuid not null references public.organizations(id), contact uuid, operator_id uuid not null,
 incoming boolean not null, ctl text unique not null, command uuid unique not null default gen_random_uuid(),
 consent_at timestamptz not null default clock_timestamp(), stopped timestamptz, confirmed boolean not null default false,
 ai_consent boolean not null default false, last_line timestamptz, partial boolean not null default false,
 state text not null default 'waiting' check(state in ('waiting','sent','taken','running','ready','unavailable','budget','failed')),
 ticket uuid unique, expires timestamptz, tries int not null default 0,
 insight jsonb, task_id uuid, dismissed_at timestamptz
);
create table sales_private.call_segments(
 review_id uuid not null references sales_private.call_reviews(id) on delete cascade,
 event_id uuid not null, spoken_at timestamptz not null, track text not null check(track in ('inbound','outbound','unknown')),
 line text not null check(length(line) between 1 and 16000), primary key(review_id,event_id)
);
create index review_time on sales_private.call_reviews(org,consent_at desc);
create index review_queue on sales_private.call_reviews(state,expires) where state in ('waiting','sent','taken','running');
create index review_speech on sales_private.call_segments(review_id,spoken_at,event_id);
alter table sales_private.call_reviews enable row level security;
alter table sales_private.call_segments enable row level security;
revoke all on sales_private.call_reviews,sales_private.call_segments from public,anon,authenticated,anka_sales_only;

-- Store only usage in the existing shared ledger. A call needs no synthetic company.
alter table public.sales_research_runs add column voice_review_id uuid unique references sales_private.call_reviews(id),
 drop constraint sales_run_one_subject,
 add constraint sales_run_one_subject check (
 (voice_review_id is null and ((company_id is not null and prospect_id is null and web_check_id is null) or
 (company_id is null and num_nonnulls(prospect_id,web_check_id)=1 and contact_id is null and mode='research'))) or
 (voice_review_id is not null and num_nonnulls(company_id,contact_id,prospect_id,web_check_id)=0 and mode='call_analysis'));

create function public.sales_call_capture(op text,p jsonb)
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
   select * into v from sales_private.voice_attempt where id=aid and org=company and agent=who and contact=(p->>'target')::uuid
    and answered is not null and stopped is null and finished is null and not recording and transcript_consent is null for update;
   if not found or not exists(select from public.sales_records r where r.id=v.contact and r.organization_id=company and r.kind='contact'
     and not r.archived and (r.owner_id=who or sales_private.callhippo_role(company,who) in ('manager','admin'))) then return null;end if;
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
revoke all on function public.sales_call_capture(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_call_capture(text,jsonb) to service_role;

-- A hangup or explicit end closes the call. Wait for final provider events before dispatch.
create function sales_private.dispatch_call_reviews() returns void language plpgsql security definer set search_path='' as $$
declare item uuid; key_id uuid;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('sales-call-review',0)) then return;end if;
 update sales_private.call_reviews set state='failed',ticket=null where state='running' and expires<now();
 update sales_private.call_reviews set state='unavailable',ticket=null where state in ('sent','taken') and expires<now() and tries>=3;
 for item in select s.id from sales_private.call_reviews s
  left join sales_private.incoming_calls i on s.incoming and i.id=s.id
  left join sales_private.voice_attempt v on not s.incoming and v.id=s.id
  where s.confirmed and s.ai_consent and s.last_line<now()-interval '20 seconds'
   and coalesce(i.ended,v.finished,v.stopped)<now()-interval '20 seconds'
   and (s.state='waiting' or (s.state in ('taken','sent') and s.expires<now() and s.tries<3))
  order by s.consent_at limit 6 for update of s skip locked
 loop
  key_id=gen_random_uuid();
  update sales_private.call_reviews set ticket=key_id,state='sent',expires=now()+interval '2 minutes',tries=tries+1 where id=item;
  perform net.http_post(url:='https://fhoxaogfjszftoqtnbav.supabase.co/functions/v1/sales-call-review',
    body:=jsonb_build_object('ticket',key_id),timeout_milliseconds:=95000);
 end loop;
end $$;
revoke all on function sales_private.dispatch_call_reviews() from public,anon,authenticated,anka_sales_only;

create function public.sales_call_review_worker(op text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s sales_private.call_reviews; cfg public.sales_research_provider; cost bigint; spent bigint; content text; good boolean;
begin
 select * into s from sales_private.call_reviews where ticket=(p->>'ticket')::uuid and expires>now()
  and confirmed and ai_consent for update;
 if not found then return null;end if;
 if op='finish' and s.state='running' then
  cost=(p->>'actual')::bigint;
  if cost<0 then cost=null;end if;
  good=cost is not null and nullif(trim(p#>>'{review,summary,text}'),'') is not null;
  update public.sales_research_runs set actual=cost,status=case when cost is null then 'charge_unknown' when good then 'complete' else 'failed' end
   where voice_review_id=s.id and status='reserved';
  if not found then raise exception 'No pending usage';end if;
  update sales_private.call_reviews set state=case when good then 'ready' else 'failed' end,
   insight=case when good then p->'review' end,ticket=null where id=s.id;
  return 'true'::jsonb;
 end if;
 if op='unavailable' then
  update sales_private.call_reviews set ticket=null,state='unavailable' where id=s.id and state='taken';
  return null;
 end if;
 if not ((op='take' and s.state='sent') or (op='reserve' and s.state='taken')) then return null;end if;
 select * into cfg from public.sales_research_provider where organization_id=s.org for update;
 if not found or not sales_private.voice_allowed(s.org,s.operator_id) or
  (s.contact is not null and not exists(select from public.sales_records where id=s.contact and organization_id=s.org and not archived))
 then
  update sales_private.call_reviews set ticket=null,state='unavailable' where id=s.id;
  return null;
 end if;
 if op='take' then
  select string_agg(line,E'\n' order by spoken_at,event_id) into content from sales_private.call_segments where review_id=s.id;
  if content is null then return null;end if;
  update sales_private.call_reviews set state='taken' where id=s.id;
  return jsonb_build_object('org',s.org,'connection',cfg.connection_id,'transcript',content,'partial',s.partial);
 end if;
 cost=(p->>'ceiling')::bigint;
 if cost is null or cost<1 or cfg.connection_id is distinct from (p->>'connection')::uuid then return null;end if;
 select coalesce(sum(coalesce(actual,reserved)),0) into spent from public.sales_research_runs
  where organization_id=s.org and created_at>=date_trunc('day',now(),'UTC');
 if cost>cfg.request_limit_microusd or spent+cost>cfg.daily_limit_microusd then
  update sales_private.call_reviews set state='budget',ticket=null where id=s.id;
  return 'false'::jsonb;
 end if;
 insert into public.sales_research_runs(id,voice_review_id,organization_id,actor_id,mode,prompt_hash,reserved)
 values(gen_random_uuid(),s.id,s.org,s.operator_id,'call_analysis','voice-review:'||s.id,cost);
 update sales_private.call_reviews set state='running',expires=now()+interval '4 minutes' where id=s.id;
 return 'true'::jsonb;
end $$;
revoke all on function public.sales_call_review_worker(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_call_review_worker(text,jsonb) to service_role;

-- Managers see coaching. Agents must own the active contact and have handled this call.
create function public.sales_call_reviews(company uuid, calls uuid[], speech boolean default false)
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
 and (manager or (r.owner_id=who and s.operator_id=who)));
end $$;
revoke all on function public.sales_call_reviews(uuid,uuid[],boolean) from public,anon;
grant execute on function public.sales_call_reviews(uuid,uuid[],boolean) to authenticated,anka_sales_only;

-- A proposal is inert until the call handler explicitly accepts an edited task for their own contact.
create function public.sales_review_followup(company uuid, activity uuid, decision text, title_text text default null, deadline timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid=auth.uid(); lvl text=public.sales_role(company); s sales_private.call_reviews; r public.sales_records; task uuid;
begin
 if who is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
 or coalesce(lvl,'') not in ('rep','manager','admin') or sales_private.callhippo_role(company,who) is distinct from lvl
 then raise insufficient_privilege; end if;
 select * into s from sales_private.call_reviews where id=activity and org=company and operator_id=who
  and state='ready' and insight#>>'{next,text}' is not null for update;
 if not found then raise insufficient_privilege;end if;
 select * into r from public.sales_records where id=s.contact and organization_id=company and owner_id=who and kind='contact' and not archived for update;
 if not found then raise insufficient_privilege;end if;
 if s.task_id is not null then return jsonb_build_object('task',s.task_id);end if;
 if s.dismissed_at is not null then return '{"dismissed":true}'::jsonb;end if;
 if decision='dismiss' then
  update sales_private.call_reviews set dismissed_at=now() where id=s.id;
  return '{"dismissed":true}'::jsonb;
 end if;
 if decision is distinct from 'confirm' or deadline is null or not isfinite(deadline) or deadline<=now()
  or coalesce(length(trim(title_text)),0) not between 1 and 250 or sales_private.sales_declined(r.id)
  or sales_private.sales_stopped(company,r.id,r.details,'phone') or sales_private.sales_stopped(company,r.id,r.details,'email')
  or not exists(select from public.sales_activities where id=s.id and record_id=r.id and kind='Call')
  or exists(select from public.sales_tasks t where t.record_id=r.id and (t.activity_id=s.id or
    (t.completed_at is null and (t.work_type='promise' or lower(trim(t.title))=lower(trim(title_text))))))
 then raise exception 'Review existing follow-ups, restrictions and time first';end if;
 insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at,work_type)
 values(r.id,s.id,who,trim(title_text),deadline,'retry') returning id into task;
 update sales_private.call_reviews set task_id=task where id=s.id;
 return jsonb_build_object('task',task);
end $$;
revoke all on function public.sales_review_followup(uuid,uuid,text,text,timestamptz) from public,anon;
grant execute on function public.sales_review_followup(uuid,uuid,text,text,timestamptz) to authenticated,anka_sales_only;
select cron.schedule('sales-call-review','* * * * *','select sales_private.dispatch_call_reviews()');
notify pgrst,'reload schema';

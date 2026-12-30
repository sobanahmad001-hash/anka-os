-- NULL keeps the existing prompt. Only a deliberate per-organization rollout
-- timestamp can enable automatic capture, and only for calls begun afterwards.
alter table sales_private.voice_route add column automatic_reviews_since timestamptz;
alter table sales_private.call_reviews
 add column automatic_at timestamptz,
 alter column consent_at drop not null,
 add constraint review_authorization_source check (
  (automatic_at is null and consent_at is not null) or
  (automatic_at is not null and consent_at is null and not ai_consent));
comment on column sales_private.call_reviews.automatic_at is
 'Automatic transcription and AI review under the organization setting. Permission handled outside Sales. No agent confirmation.';
create index review_capture_time on sales_private.call_reviews(org,coalesce(automatic_at,consent_at) desc);

-- Apply narrow changes to the existing worker, visibility and budget logic.
-- Abort if any expected clause has changed since this migration was tested.
do $migration$
declare item record; definition text;
begin
 for item in select * from (values
  ('public.sales_call_capture(text,jsonb)','stamp<s.consent_at','stamp<coalesce(s.automatic_at,s.consent_at)'),
  ('public.sales_call_capture(text,jsonb)','elsif op<>''start'' or s.stopped','elsif op<>''start'' or s.automatic_at is not null or s.stopped'),
  ('sales_private.dispatch_call_reviews()','s.confirmed and s.ai_consent','s.confirmed and (s.ai_consent or s.automatic_at is not null)'),
  ('sales_private.dispatch_call_reviews()','order by s.consent_at','order by coalesce(s.automatic_at,s.consent_at)'),
  ('public.sales_call_review_worker(text,jsonb)','and confirmed and ai_consent for update','and confirmed and (ai_consent or automatic_at is not null) for update'),
  ('public.sales_call_reviews(uuid,uuid[],boolean)','order by consent_at desc','order by coalesce(automatic_at,consent_at) desc'),
  ('public.sales_call_reviews(uuid,uuid[],boolean)','s.consent_at','coalesce(s.automatic_at,s.consent_at)'),
  ('public.sales_call_reviews(uuid,uuid[],boolean)','when not s.ai_consent','when s.automatic_at is null and not s.ai_consent'),
  ('public.sales_manager_ops(uuid,integer)','v.consent_at between','coalesce(v.automatic_at,v.consent_at) between')
 ) as edits(signature,original,replacement) loop
  definition=pg_get_functiondef(item.signature::regprocedure);
  if strpos(definition,item.original)=0 then raise exception 'Review changes to %',item.signature;end if;
  execute replace(definition,item.original,item.replacement);
 end loop;
end $migration$;

-- Only sales-voice supplies the stored call identity. Never accept a browser
-- assertion of connection, policy, ownership or a provider control token.
create function public.sales_automatic_review(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 aid uuid=(p->>'id')::uuid; who uuid=(p->>'agent')::uuid; company uuid=(p->>'company')::uuid;
 inbound boolean=(p->>'incoming')::boolean; rec uuid; control_id text; began timestamptz;
 v sales_private.voice_attempt; i sales_private.incoming_calls; s sales_private.call_reviews;
begin
 if aid is null or who is null or company is null or inbound is null then return null;end if;
 select * into s from sales_private.call_reviews
  where id=aid and org=company and operator_id=who and incoming=inbound;
 if found then
  return jsonb_build_object('phase',case
   when s.automatic_at is null then 'manual'
   when s.stopped is not null then 'off'
   when s.confirmed then 'on'
   when s.automatic_at<clock_timestamp()-interval '15 seconds' then 'uncertain'
   else 'starting' end);
 end if;
 if inbound then
  select * into i from sales_private.incoming_calls where id=aid and org=company and picked=who
   and claim=(p->>'claim')::uuid and connected is not null and ended is null
   and greeting is null and recording is null for update;
  if not found then return null;end if;
  control_id=i.control; rec=i.contact; began=i.started;
 else
  select * into v from sales_private.voice_attempt where id=aid and org=company and agent=who
   and dialed is not null and answered is not null and stopped is null and finished is null
   and not recording and transcript_consent is null for update;
  if not found then return null;end if;
  control_id=v.customer_leg; rec=v.contact; began=v.started;
 end if;
 if not exists(select from sales_private.voice_route r where r.org=company
   and r.automatic_reviews_since<=began and r.enabled and not r.recording)
 then return jsonb_build_object('phase','manual');end if;
 if nullif(control_id,'') is null or sales_private.voice_allowed(company,who) is not true
  or (not inbound and v.quick_id is null and not exists(
   select from public.sales_records r where r.id=rec and r.organization_id=company and r.kind='contact'
    and not r.archived and (r.owner_id=who or sales_private.operator_role(company,who) in ('manager','admin'))))
 then return jsonb_build_object('phase','unavailable');end if;

 -- The primary key arbitrates signed webhook retries and simultaneous status
 -- polls. Only the winner receives a command. A stop never frees the claim.
 insert into sales_private.call_reviews(id,org,operator_id,contact,incoming,ctl,consent_at,automatic_at)
  values(aid,company,who,rec,inbound,control_id,null,clock_timestamp())
  on conflict do nothing returning * into s;
 if not found then return jsonb_build_object('phase','starting');end if;
 return jsonb_build_object('phase','starting','command',s.command,'control',s.ctl);
end $$;
revoke all on function public.sales_automatic_review(jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_automatic_review(jsonb) to service_role;

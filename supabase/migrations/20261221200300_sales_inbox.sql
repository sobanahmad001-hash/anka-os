-- Only mailbox acceptance clears an incoming email. A manual email note cannot do so.
create function sales_private.waiting_reply(contact uuid) returns table(at timestamptz,channel text)
language sql stable security definer set search_path='' as $$
 with recent as (
  select distinct on (coalesce(a.details->>'manual_channel',a.kind))
   a.occurred_at,coalesce(a.details->>'manual_channel',a.kind) source,a.details->>'direction' direction
  from public.sales_activities a where a.record_id=$1 and
   ((a.kind='Email' and (a.details->>'direction'='in' or exists(
     select from sales_private.agent_mail m where m.id=a.id and m.contact_id=$1 and m.direction='out' and m.state='accepted')))
    or (a.kind='Note' and a.details->>'manual_channel' in ('LinkedIn','WhatsApp')))
  order by coalesce(a.details->>'manual_channel',a.kind),a.occurred_at desc,a.id desc
 )
 select occurred_at,source from recent where direction in ('incoming','in') order by occurred_at,source limit 1
$$;
revoke all on function sales_private.waiting_reply(uuid) from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_communications(company uuid, target uuid default null,
 channel text default null, term text default '', page_no int default 0, activity uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid=auth.uid();
 access_name text=public.sales_role(company);
 manager boolean=access_name in ('admin','manager');
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only')
  or coalesce(access_name,'') not in ('admin','manager','rep') or coalesce(channel,'Call') not in ('Call','Email','LinkedIn','WhatsApp','Incoming')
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
  select a.id,coalesce(a.details->>'manual_channel',a.kind) kind,a.occurred_at as "at",a.summary,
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
   and (target is null or r.id=target) and (a.kind in ('Call','Email') or (a.kind='Note' and a.details->>'manual_channel' in ('LinkedIn','WhatsApp')))
   and (channel is null or coalesce(a.details->>'manual_channel',a.kind)=channel
     or (channel='Incoming' and a.details->>'direction' in ('incoming','in','inbound')))
   and strpos(lower(concat_ws(' ',r.name,r.details->>'company_name',r.details->>'company',m.subject)),lower(left(coalesce(term,''),100)))>0
  order by a.occurred_at desc,a.id desc limit 26 offset page_no*25
 ) t);
end $$;
revoke all on function public.sales_communications(uuid,uuid,text,text,int,uuid) from public,anon;
grant execute on function public.sales_communications(uuid,uuid,text,text,int,uuid) to authenticated,anka_sales_only;

CREATE OR REPLACE FUNCTION public.sales_mail_transport(org uuid, actor uuid, op text, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
<<mail_action>>
declare box sales_private.agent_mailboxes; msg sales_private.agent_mail; parent sales_private.agent_mail;
  rec public.sales_records; peer text; address text; credential text; wire_id text; subject_line text; message_body text;
  rid uuid; tid uuid; secret_id uuid; cursor_row sales_private.mail_cursors; result jsonb;
  actor_role text=sales_private.callhippo_role(org,actor);
begin
  -- Reuse the same active Sales membership check as the dialer.
  if coalesce(actor_role,'') not in ('manager','admin','rep')
    then raise exception 'Sales agent access required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||actor::text||'mail',0));
  select * into box from sales_private.agent_mailboxes b where b.org_id=org and b.actor_id=actor;
  if op='status' then return jsonb_build_object('connected',box.id is not null,'address',box.address,
    'reconnect',coalesce(box.reconnect,false),'checked_at',box.checked_at); end if;
  if op='connect' then
    address=lower(trim(payload->>'address')); credential=payload->>'password';
    if address is null or address !~ '^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+[.][A-Za-z]+$'
      or length(address)>254 or coalesce(length(credential),0) not between 1 and 512 then raise exception 'Invalid mailbox'; end if;
    if box.id is null then
      secret_id=vault.create_secret(credential);
      insert into sales_private.agent_mailboxes(org_id,actor_id,address,secret_id) values(org,actor,address,secret_id);
    else
      if box.address<>address then raise exception 'Reconnect the original mailbox'; end if;
      perform vault.update_secret(box.secret_id,credential);
      update sales_private.agent_mailboxes set reconnect=false,checked_at=now() where id=box.id;
    end if;
    return jsonb_build_object('connected',true,'address',address);
  end if;
  if box.id is null then raise exception 'Connect your mailbox'; end if;
  if op='auth_failed' then
    update sales_private.agent_mailboxes set reconnect=true where id=box.id and checked_at=(payload->>'version')::timestamptz;
    return '{}';
  end if;
  if op='finish' then
    select * into strict msg from sales_private.agent_mail m where m.mailbox_id=box.id and m.contact_id=(payload->>'contact')::uuid and m.request_id=(payload->>'request')::uuid;
    if msg.state='pending' and payload->>'state' in ('accepted','rejected','unknown') then
      update sales_private.agent_mail set state=payload->>'state' where id=msg.id returning * into msg;
      if msg.state='accepted' then
        insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
          values(msg.id,msg.contact_id,actor,'Email',msg.occurred_at,'Individual email accepted for sending','{"direction":"out"}');
      end if;
    end if;
    return jsonb_build_object('state',msg.state);
  end if;
  select * into rec from public.sales_records r where r.id=(payload->>'contact')::uuid and r.organization_id=org
    and (r.owner_id=actor or actor_role in ('manager','admin')) and r.kind='contact' and not r.archived for share;
  if not found then raise exception 'Assigned contact required'; end if;
  peer=lower(trim(coalesce(nullif(rec.details->>'email',''),nullif(rec.details->>'verified_email',''),rec.details->>'public_email')));
  if op='list' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'subject',m.subject,'body',m.body,'direction',m.direction,
      'thread',m.thread_id,'state',m.state,'at',m.occurred_at,'peer',m.peer) order by m.occurred_at,m.id),'[]')
      from (select * from sales_private.agent_mail where mailbox_id=box.id and contact_id=rec.id order by occurred_at desc,id desc limit 100) m);
  end if;
  if peer is null or peer !~ '^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+[.][A-Za-z]+$' or length(peer)>254 then raise exception 'Choose one valid contact email'; end if;
  if box.reconnect then raise exception 'Reconnect your mailbox'; end if;
  if op in ('reserve','sync') then
    select v.decrypted_secret into strict credential from vault.decrypted_secrets v where v.id=box.secret_id;
    result=jsonb_build_object('password',credential,'sender',box.address,'recipient',peer,'connected_at',box.connected_at,'version',box.checked_at);
  end if;
  if op='sync' then
    if exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and r.id<>rec.id
      and lower(trim(coalesce(nullif(r.details->>'email',''),nullif(r.details->>'verified_email',''),r.details->>'public_email')))=peer)
      then raise exception 'Resolve duplicate addresses before syncing'; end if;
    select * into cursor_row from sales_private.mail_cursors c where c.mailbox_id=box.id and c.contact_id=rec.id and c.peer=mail_action.peer;
    return result||jsonb_build_object('validity',cursor_row.validity,'last_uid',coalesce(cursor_row.last_uid,0));
  end if;
  if op='reserve' then
    subject_line=trim(payload->>'subject'); message_body=payload->>'body'; rid=(payload->>'request')::uuid;
    if rid is null or coalesce(length(subject_line),0) not between 1 and 240 or subject_line ~ '[[:cntrl:]]'
      or coalesce(length(trim(message_body)),0) not between 1 and 32000 then raise exception 'Check subject and message'; end if;
    if nullif(payload->>'parent','') is not null then
      select * into strict parent from sales_private.agent_mail m where m.id=(payload->>'parent')::uuid and m.mailbox_id=box.id
        and m.contact_id=rec.id and m.peer=mail_action.peer and m.state in ('accepted','received');
    end if;
    select * into msg from sales_private.agent_mail m where m.mailbox_id=box.id and m.request_id=rid;
    if found then
      if msg.contact_id<>rec.id or msg.subject<>subject_line or msg.body<>message_body or msg.peer<>peer or msg.parent_id is distinct from parent.id
        then raise exception 'Request content changed'; end if;
      return jsonb_build_object('state',msg.state,'duplicate',true);
    end if;
    if sales_private.prospect_blocked(rec.details) or exists(select from sales_private.prospects p where p.org_id=org
      and (p.state='blocked' or sales_private.prospect_blocked(p.person)) and ('e:'||mail_action.peer)=any(p.match_keys)) or exists(select from public.sales_records r where r.organization_id=org and r.kind='contact'
      and sales_private.prospect_blocked(r.details) and ('e:'||mail_action.peer)=any(sales_private.prospect_keys(r.details)))
      then raise exception 'Email suppressed'; end if;
    if exists(select from sales_private.agent_mail m where m.mailbox_id=box.id and m.contact_id=rec.id and m.peer=mail_action.peer
      and m.state in ('pending','unknown') and m.subject=subject_line and m.body=message_body)
      then raise exception 'Check previous delivery before repeating'; end if;
    wire_id='<'||rid||'.'||box.id||'@'||split_part(box.address,'@',2)||'>';
    insert into sales_private.agent_mail(mailbox_id,contact_id,peer,message_id,thread_id,parent_id,request_id,subject,body,direction,state)
      values(box.id,rec.id,peer,wire_id,coalesce(parent.thread_id,gen_random_uuid()),parent.id,rid,subject_line,message_body,'out','pending');
    return result||jsonb_build_object('message_id',wire_id,'reply_to',parent.message_id,'subject',subject_line);
  end if;
  if op='receive' then
    if exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and r.id<>rec.id
      and lower(trim(coalesce(nullif(r.details->>'email',''),nullif(r.details->>'verified_email',''),r.details->>'public_email')))=peer)
      then raise exception 'Resolve duplicate addresses before syncing'; end if;
    if payload->>'peer' is distinct from peer then raise exception 'Contact address changed'; end if;
    for result in select value from jsonb_array_elements(payload->'messages') loop
      wire_id=result->>'message_id';
      if coalesce(length(wire_id),0) not between 5 and 500 or wire_id ~ '[[:cntrl:]]' then continue; end if;
      select * into parent from sales_private.agent_mail m where m.mailbox_id=box.id and m.contact_id=rec.id and m.peer=mail_action.peer
        and m.message_id in (select jsonb_array_elements_text(result->'references')) order by m.occurred_at desc limit 1;
      insert into sales_private.agent_mail(mailbox_id,contact_id,peer,message_id,thread_id,parent_id,subject,body,direction,state,occurred_at)
        values(box.id,rec.id,peer,wire_id,coalesce(parent.thread_id,gen_random_uuid()),parent.id,left(result->>'subject',240),
          left(result->>'body',32000),'in','received',(result->>'at')::timestamptz)
        on conflict(mailbox_id,message_id) do nothing returning * into msg;
      if found then
        insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
          values(msg.id,rec.id,actor,'Email',msg.occurred_at,'Individual email received','{"direction":"in"}');
      end if;
    end loop;
    insert into sales_private.mail_cursors as c values(box.id,rec.id,peer,(payload->>'validity')::bigint,(payload->>'last_uid')::bigint)
      on conflict on constraint mail_cursors_pkey do update set validity=excluded.validity,
        last_uid=case when c.validity=excluded.validity then greatest(c.last_uid,excluded.last_uid) else excluded.last_uid end;
    return '{"synced":true}';
  end if;
  raise exception 'Unsupported mailbox operation';
end $function$;

revoke all on function public.sales_mail_transport(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_mail_transport(uuid,uuid,text,jsonb) to service_role;

-- Directory entries include only brief metadata. Message text and call notes
-- are requested for one accessible contact at a time.
create or replace function public.sales_conversation_desk(company uuid,target uuid default null,page_no integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $desk$
declare
  actor uuid=auth.uid();
  access_name text=public.sales_role(company);
  manager boolean=access_name in ('manager','admin');
  box uuid;
  result jsonb;
begin
  if actor is null or auth.jwt()->>'client_id' is not null
     or coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
     or coalesce(access_name,'') not in ('admin','manager','rep')
     or sales_private.callhippo_role(company,actor) is distinct from access_name
     or page_no is null or page_no not between 0 and 10000 then raise insufficient_privilege;end if;
  select b.id into box from sales_private.agent_mailboxes b where b.org_id=company and b.actor_id=actor;
  if target is not null and not exists(
    select from public.sales_records r where r.id=target and r.organization_id=company and r.kind='contact'
     and not r.archived and (manager or r.owner_id=actor)
  ) then raise insufficient_privilege;end if;

  with contacts as materialized (
    select r.id,r.name,r.owner_id,r.details
    from public.sales_records r
    where r.organization_id=company and r.kind='contact' and not r.archived
      and (manager or r.owner_id=actor) and (target is null or r.id=target)
    order by r.id limit 300 offset (case when target is null then page_no*300 else 0 end)
  ), events as materialized (
    select a.id,a.kind,a.record_id,a.author_id,a.occurred_at as "at",a.summary,a.details,
      sales_private.business_outcome(a.details) outcome, m.subject,m.state,m.direction,m.peer,
      case when target is not null then m.body end as body,
      row_number() over(partition by a.record_id order by a.occurred_at desc,a.id desc) as seq,
      row_number() over(partition by a.record_id,a.kind,coalesce(m.direction,''),coalesce(m.state,'') order by a.occurred_at desc,a.id desc) as channel_seq
    from contacts c join public.sales_activities a on a.record_id=c.id
    left join sales_private.agent_mail m on a.kind='Email' and m.id=a.id and m.contact_id=c.id and m.mailbox_id=box
    where a.kind in ('Email','Call','Note')
  ), history as (
    select e.record_id,jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id',e.id,'kind',e.kind,'at',e.at,'actor',e.author_id,
      'direction',coalesce(e.direction,e.details->>'direction'),'state',e.state,
      'private',e.kind='Email' and e.subject is null,'subject',e.subject,'body',e.body,'peer',e.peer,
      'outcome',case when e.kind='Call' then e.outcome end,
      'seconds',case when e.kind='Call' then e.details->>'duration_seconds' end,
      'notes',case when e.kind='Note' then left(e.summary,case when target is null then 90 else 6000 end)
                   when target is not null and e.kind='Call' then e.details->>'rep_notes' end,
      'summary',case when e.kind='Call' and target is not null then e.summary end,
      'recap',case when target is not null and e.kind='Call' and public.sales_can_play_recording(e.id)
         then (select jsonb_build_object('partial',cr.analysis->'partial','statements',
           (select jsonb_agg(jsonb_build_object('summary',left(s->>'summary',600))) from
             jsonb_array_elements(case when jsonb_typeof(cr.analysis->'statements')='array' then cr.analysis->'statements' else '[]'::jsonb end) s))
          from public.sales_call_recordings cr where cr.activity_id=e.id) end
    )) order by e.at desc,e.id desc) items
    from events e where (target is null and e.channel_seq=1)
      or (target is not null and ((e.seq>page_no*30 and e.seq<=page_no*30+30)
       or (page_no=0 and e.kind='Call' and e.channel_seq<=3)))
    group by e.record_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'name',c.name,'owner',c.owner_id,'company',c.details->>'company_name',
    'city',coalesce(c.details->>'city',c.details->>'area'),
    'phone',c.details->>'phone','email',lower(trim(coalesce(nullif(c.details->>'email',''),nullif(c.details->>'verified_email',''),c.details->>'public_email',''))),
    'email_stop',sales_private.sales_stopped(company,c.id,c.details,'email'),
    'declined',sales_private.sales_declined(c.id),
    'blocker',case when sales_private.sales_stopped(company,c.id,c.details,'phone') then 'Phone restricted'
       when sales_private.sales_declined(c.id) then 'Declined' end,
    'research',case when target is not null then left(coalesce(c.details->>'brief',c.details->>'notes'),2000) end,
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at,'assignee',t.assignee_id,'category','promise') order by t.due_at)
       from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id
       where t.record_id=c.id and t.completed_at is null and (t.work_type='promise' or (t.work_type='task' and sales_private.sales_category(sales_private.business_outcome(a.details))='promise'))),'[]'::jsonb),
    'events',coalesce(h.items,'[]'::jsonb),
    'more',case when target is not null then exists(select from events e where e.record_id=c.id and e.seq>page_no*30+30) end
  ) order by c.id),'[]'::jsonb) into result from contacts c left join history h on h.record_id=c.id;
  return result;
end $desk$;
revoke all on function public.sales_conversation_desk(uuid,uuid,integer) from public,anon;
grant execute on function public.sales_conversation_desk(uuid,uuid,integer) to anka_sales_only,authenticated;

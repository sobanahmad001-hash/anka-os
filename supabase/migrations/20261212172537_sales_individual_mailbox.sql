create table sales_private.agent_mailboxes (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations,
  actor_id uuid not null references auth.users, address text not null, secret_id uuid not null,
  checked_at timestamptz not null default now(), connected_at timestamptz not null default now(),
  reconnect boolean not null default false, unique(org_id,actor_id), unique(address)
);
create table sales_private.agent_mail (
  id uuid primary key default gen_random_uuid(), mailbox_id uuid not null references sales_private.agent_mailboxes,
  contact_id uuid not null references public.sales_records, peer text not null, message_id text not null,
  thread_id uuid not null, parent_id uuid references sales_private.agent_mail, request_id uuid,
  subject text not null, body text not null, direction text not null check(direction in ('in','out')),
  state text not null check(state in ('pending','accepted','received','unknown','rejected')),
  occurred_at timestamptz not null default now(), unique(mailbox_id,message_id), unique(mailbox_id,request_id)
);
create index agent_mail_contact on sales_private.agent_mail(mailbox_id,contact_id,occurred_at);
create table sales_private.mail_cursors (
  mailbox_id uuid not null references sales_private.agent_mailboxes, contact_id uuid not null references public.sales_records,
  peer text not null, validity bigint not null, last_uid bigint not null, primary key(mailbox_id,contact_id,peer)
);
alter table sales_private.agent_mailboxes enable row level security;
alter table sales_private.agent_mail enable row level security;
alter table sales_private.mail_cursors enable row level security;
revoke all on sales_private.agent_mailboxes,sales_private.agent_mail,sales_private.mail_cursors from public,anon,authenticated,anka_sales_only;

-- The transport verifies the bearer token. This operation has no client-role grant.
create function public.sales_mail_transport(org uuid, actor uuid, op text, payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
<<mail_action>>
declare box sales_private.agent_mailboxes; msg sales_private.agent_mail; parent sales_private.agent_mail;
  rec public.sales_records; peer text; address text; credential text; wire_id text; subject_line text; message_body text;
  rid uuid; tid uuid; secret_id uuid; cursor_row sales_private.mail_cursors; result jsonb;
begin
  if not exists(select from sales_private.invitations i join auth.users u on u.id=i.user_id where i.organization_id=org
    and i.user_id=actor and i.access_level='rep' and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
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
    and r.owner_id=actor and r.kind='contact' and not r.archived for share;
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
end $$;
revoke all on function public.sales_mail_transport(uuid,uuid,text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_mail_transport(uuid,uuid,text,jsonb) to service_role;

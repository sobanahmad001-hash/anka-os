CREATE OR REPLACE FUNCTION public.sales_assigned_intake(org uuid, assignee uuid, entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); role_name text=public.sales_role(org); item jsonb; person text; firm text; email text; phone text; sector text; company_id uuid; contact_id uuid; added integer=0; skipped integer=0;
begin
 if actor is null or assignee is null or role_name is null or role_name not in ('rep','admin','manager') then raise exception 'Sales access required'; end if;
 if role_name='rep' or (role_name='manager' and assignee=actor) then
  if assignee<>actor or jsonb_array_length(entries)<>1 then raise exception 'Add your own contact';end if;
 elsif not exists(select from public.sales_agent_totals(org) a where a.agent_id=assignee) then raise exception 'Select an active Sales agent';end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 1000 or octet_length(entries::text)>2000000 then raise exception 'Use 1 to 1000 rows per batch';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  person=trim(item->>'name'); firm=trim(item->>'company');email=lower(trim(item->>'email'));phone=trim(item->>'phone');sector=trim(item->>'industry');
  if nullif(person,'') is null or length(person)>300 or length(firm)>300 or length(email)>254 or length(phone)>60 or coalesce(sector,'') not in ('HVAC','U.S. Real Estate') then raise exception 'Check the contact name, company, phone, email and industry';end if;
  if role_name<>'rep' and coalesce(email,'')='' and coalesce(phone,'')='' then raise exception 'Imported contacts need an email or phone';end if;
  if exists(select from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived and
    ((email<>'' and lower(trim(r.details->>'email'))=email) or (length(regexp_replace(phone,'[^0-9]','','g'))>=7 and regexp_replace(r.details->>'phone','[^0-9]','','g')=regexp_replace(phone,'[^0-9]','','g') and lower(trim(r.name))=lower(person)))) then skipped=skipped+1;continue;end if;
  company_id=null;
  if nullif(firm,'') is not null then
   select r.id into company_id from public.sales_records r where r.organization_id=org and r.owner_id=assignee and r.kind='company' and not r.archived and lower(trim(r.name))=lower(firm) order by r.created_at limit 1;
   if company_id is null then insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'company',firm,assignee,jsonb_build_object('industry',sector)) returning id into company_id;end if;
  end if;
  insert into public.sales_records(organization_id,kind,name,owner_id,details) values(org,'contact',person,assignee,jsonb_strip_nulls(jsonb_build_object('email',email,'phone',phone,'industry',sector,'company_name',nullif(firm,'')))) returning id into contact_id;
  if company_id is not null then insert into public.sales_relations(record_id,related_id,relation) values(contact_id,company_id,'company');end if;
  added=added+1;
 end loop;
 return jsonb_build_object('added',added,'skipped',skipped,'contact_id',case when added=1 then contact_id end);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_check_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from public.organization_memberships where organization_id=new.organization_id and user_id=new.owner_id and status='active' and member_kind='team') and not exists(select from sales_private.invitations where organization_id=new.organization_id and user_id=new.owner_id and access_level in ('rep','manager')) then
    raise exception 'Choose an active team member';
  end if;
  new.updated_at=clock_timestamp();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_log_entry(entry_id uuid, target uuid, entry_kind text, happened timestamp with time zone, body text, metadata jsonb, next_title text, next_due timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rec public.sales_records; previous public.sales_activities;
begin
  select * into strict rec from public.sales_records where id=target for share;
  if not coalesce(public.sales_admin(rec.organization_id) or (public.sales_role(rec.organization_id)='manager' and rec.kind='contact' and not rec.archived) or (public.sales_role(rec.organization_id)='rep' and rec.owner_id=auth.uid()),false) then raise exception 'Sales write access required'; end if;
  if (nullif(trim(next_title),'') is null) <> (next_due is null) then raise exception 'Provide both task title and due date'; end if;
  insert into public.sales_activities(id,record_id,kind,occurred_at,summary,details)
  values(entry_id,target,entry_kind,happened,body,metadata) on conflict(id) do nothing;
  if not found then
    select * into strict previous from public.sales_activities where id=entry_id;
    if previous.author_id<>auth.uid() or previous.record_id<>target or previous.summary<>body or previous.kind<>entry_kind or previous.occurred_at<>happened or previous.details<>metadata then raise exception 'Activity identifier already used'; end if;
    if exists(select 1 from public.sales_tasks where activity_id=entry_id and (title is distinct from next_title or due_at is distinct from next_due)) or ((next_due is not null) <> exists(select 1 from public.sales_tasks where activity_id=entry_id)) then raise exception 'Task differs from saved entry'; end if;
    return entry_id;
  end if;
  if next_due is not null then
    insert into public.sales_tasks(record_id,activity_id,assignee_id,title,due_at) values(target,entry_id,auth.uid(),next_title,next_due);
  end if;
  return entry_id;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_validate_assignee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rec public.sales_records;
begin
 select * into strict rec from public.sales_records where id=new.record_id;
 if exists(select from sales_private.invitations i where i.organization_id=rec.organization_id and i.user_id=new.assignee_id
    and (i.access_level='manager' or (i.access_level='rep' and rec.owner_id=i.user_id))) then return new;end if;
 if not exists(select from public.organization_memberships m left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=rec.organization_id and m.user_id=new.assignee_id and m.status='active' and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin') or a.access_level='manager' or (a.access_level='rep' and rec.owner_id=m.user_id))) then
 raise exception 'Choose a Sales assignee with access to this record';end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_task_reminder()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid;
begin
 if tg_op='UPDATE' and (old.assignee_id,old.due_at,old.completed_at) is not distinct from (new.assignee_id,new.due_at,new.completed_at) then return new;end if;
 select organization_id into strict org from public.sales_records where id=new.record_id;
 update public.notifications set archived_at=now() where organization_id=org and entity_type='sales_task' and entity_id=new.id and archived_at is null;
 if new.completed_at is null and not exists(select from sales_private.invitations i where i.organization_id=org and i.user_id=new.assignee_id) then
 insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,action_url)
 values(org,new.assignee_id,'task_assigned','Sales follow-up','Due '||to_char(new.due_at at time zone 'UTC','YYYY-MM-DD HH24:MI')||' UTC','sales_task',new.id,'/sphere/sales?record='||new.record_id::text);
 end if;
 return new;
end $function$;
create or replace function sales_private.call_number(raw text) returns text
language sql immutable strict set search_path='' as $$
 with n as (select regexp_replace(trim(raw),'[ ().-]','','g') as v)
 select case when v ~ '^[2-9][0-9]{9}$' then '+1'||v
             when v ~ '^1[2-9][0-9]{9}$' then '+'||v
             when v ~ '^[+][1-9][0-9]{6,14}$' then v
             when v ~ '^00[1-9][0-9]{6,14}$' then '+'||substr(v,3) end from n
$$;
revoke all on function sales_private.call_number(text) from public,anon,authenticated,anka_sales_only;
CREATE OR REPLACE FUNCTION public.sales_receive_callhippo_activity(token_digest text, event jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid; agent uuid; can_review boolean; reason text; contacts uuid[]; activity uuid; phone text; sid text;
  direction text := lower(event->>'callType'); status text := lower(event->>'status');
  at_time timestamptz; seconds integer;
begin
  select organization_id into org from public.sales_callhippo_connections where token_hash=token_digest;
  if org is null then return false; end if;
  if lower(coalesce(event->>'activityType',event->>'type','')) <> 'call' then return true; end if;
  sid=event->>'callSid';
  if sid is null or length(sid) not between 1 and 180 or direction is null or direction not in ('incoming','outgoing')
     or status is null or status not in ('completed','missed','rejected','voicemail','welcome message','ivr message','unavailable','cancelled','no answer') then return true; end if;
  phone=regexp_replace(case direction when 'incoming' then event->>'from' else event->>'to' end,'[ ().-]','','g');
  at_time=coalesce(event->>'startTime',event->>'time')::timestamptz;
  if at_time is null or not isfinite(at_time) then return true; end if;
  if event->>'durationSeconds' ~ '^[0-9]{1,7}$' then seconds=(event->>'durationSeconds')::integer; end if;
  insert into public.sales_callhippo_receipts(organization_id,call_sid) values(org,sid) on conflict do nothing;
  select activity_id into activity from public.sales_callhippo_receipts
    where organization_id=org and call_sid=sid for update;
  if activity is not null then return true; end if;
  phone=sales_private.call_number(phone);
  select u.id,(i.access_level='manager' or a.access_level='manager' or m.role in ('system_owner','operations_admin'))
    into agent,can_review from auth.users u
    left join sales_private.invitations i on i.organization_id=org and i.user_id=u.id
    left join public.organization_memberships m on m.organization_id=org and m.user_id=u.id and m.status='active' and m.member_kind='team'
    left join public.sales_access a on a.user_id=u.id and a.organization_id=m.organization_id
    where lower(u.email)=lower(trim(event->>'email')) and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now())
      and (i.access_level in ('rep','manager') or a.access_level in ('rep','manager') or m.role in ('system_owner','operations_admin'));
  if agent is null then reason='unknown_agent';
  elsif phone is null then reason='invalid_number';
  else
    select array_agg(r.id) into contacts from public.sales_records r
     where r.organization_id=org and r.kind='contact' and not r.archived
       and sales_private.call_number(r.details->>'phone')=phone;
    if contacts is null then reason='no_contact';
    elsif cardinality(contacts)<>1 then reason='ambiguous_number';
    elsif not exists(select from public.sales_records r where r.id=contacts[1] and (r.owner_id=agent or can_review) and r.created_at<=at_time+interval '1 minute') then reason='contact_not_eligible';
    elsif exists(select from public.sales_activities x where x.record_id=contacts[1] and x.author_id=agent and x.kind='Call'
      and x.details->>'source' is distinct from 'CallHippo' and x.occurred_at between at_time-interval '1 minute' and at_time+make_interval(secs=>coalesce(seconds,0))+interval '5 minutes') then reason='manual_call_review';
    end if;
  end if;
  if reason is not null then
    update public.sales_callhippo_receipts set outcome=reason where organization_id=org and call_sid=sid;
    return true;
  end if;
  activity=gen_random_uuid();
  insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
  values(activity,contacts[1],agent,'Call',at_time,'CallHippo · '||initcap(direction)||' · '||initcap(status),
    jsonb_strip_nulls(jsonb_build_object('source','CallHippo','outcome',status,'duration_seconds',seconds)));
  update public.sales_callhippo_receipts set activity_id=activity,outcome='logged' where organization_id=org and call_sid=sid;
  return true;
end $function$;

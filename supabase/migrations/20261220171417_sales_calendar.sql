-- Calendar credentials never enter a Sales record or a browser session.
create table sales_private.organizer (
 org uuid primary key, actor uuid not null, address text not null, credential jsonb not null,
 enabled boolean not null default false, availability text, zone text not null default 'America/Chicago',
 first_hour int not null default 8, last_hour int not null default 17,
 updated timestamptz default now(), check(first_hour>=0 and last_hour<=24 and first_hour<last_hour)
);
create table sales_private.calendar_login (
 digest text primary key, org uuid not null, actor uuid not null, verifier jsonb not null, expires timestamptz not null
);
alter table sales_private.organizer enable row level security;
alter table sales_private.calendar_login enable row level security;
revoke all on sales_private.organizer,sales_private.calendar_login from public,anon,authenticated,anka_sales_only;
alter table sales_private.sales_meetings
 add column hold_until timestamptz, add column calendar_state text,
 add column guest_email text, add column synced_at timestamptz,
 add column change_start timestamptz;
create index sales_calendar_window on sales_private.sales_meetings(org,closer,starts) where state in ('pending','accepted');

create function sales_private.calendar_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.calendar_state is not null and coalesce(current_setting('anka.calendar_write',true),'')<>'authorized' then
  if old.calendar_state='sending' or new.starts<>old.starts or new.ends<>old.ends or new.closer<>old.closer or
     new.invite<>old.invite or new.link is distinct from old.link or new.state not in ('held','missed') then
   raise exception 'Manage the linked event in Calendar';
  end if;
 end if;
 if tg_op='UPDATE' and old.state='pending' and old.hold_until<=now() and old.calendar_state is null
   and new.state='accepted' then raise exception 'Hold expired. Agree a new time';end if;
 if new.state in ('pending','accepted') and (tg_op='INSERT' or new.starts<>old.starts or new.ends<>old.ends or new.closer<>old.closer or new.state<>old.state or new.calendar_state is distinct from old.calendar_state or new.change_start is distinct from old.change_start) then
  perform pg_advisory_xact_lock(hashtextextended('discovery:'||new.org::text||new.closer::text,0));
  if new.state='pending' and new.calendar_state is null then
   if new.starts<=now() then raise exception 'Choose a future meeting time';end if;
   -- Never expire invitations already sent or confirmed outside Anka.
   new.hold_until=case when new.invite='pending' then least(new.starts,now()+interval '15 minutes') end;
  end if;
  if exists(select from sales_private.sales_meetings x where x.id<>new.id and x.org=new.org and x.closer=new.closer
    and (x.state='accepted' or (x.state='pending' and (x.hold_until is null or x.hold_until>now() or x.calendar_state='sending')))
    and (tstzrange(x.starts,x.ends,'[)') && tstzrange(new.starts,new.ends,'[)')
      or (x.change_start is not null and tstzrange(x.change_start,x.change_start+interval '30 minutes','[)') && tstzrange(new.starts,new.ends,'[)'))
      or (new.change_start is not null and (tstzrange(x.starts,x.ends,'[)') && tstzrange(new.change_start,new.change_start+interval '30 minutes','[)')
        or x.change_start=new.change_start)))) then raise exception 'Time just taken. Choose another slot';end if;
 end if;
 return new;
end $$;
revoke all on function sales_private.calendar_guard() from public,anon,authenticated,anka_sales_only;
create trigger calendar_guard before insert or update on sales_private.sales_meetings for each row execute function sales_private.calendar_guard();

create function sales_private.expire_calendar_holds() returns void language sql security definer set search_path='' as $$
 update sales_private.sales_meetings set state='cancelled',result='Hold expired · agree a new time',revision=revision+1
 where state='pending' and calendar_state is null and hold_until<=now();
$$;
revoke all on function sales_private.expire_calendar_holds() from public,anon,authenticated,anka_sales_only;
do $$begin
 if exists(select from pg_extension where extname='pg_cron') then
 perform cron.schedule('sales-expire-discovery-holds','* * * * *','select sales_private.expire_calendar_holds()');
 end if;
end$$;

-- Only the server has EXECUTE. It authenticates the bearer before supplying the actor.
create function public.sales_calendar_bridge(operation text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 o uuid=(payload->>'org')::uuid; a uuid=(payload->>'actor')::uuid;
 u text; c sales_private.organizer; s sales_private.calendar_login;
 m sales_private.sales_meetings; r public.sales_records; guest text; start_at timestamptz;
begin
 if operation='consume' then
  delete from sales_private.calendar_login where digest=payload->>'digest' and expires>now() returning * into strict s;
  if sales_private.callhippo_role(s.org,s.actor) is distinct from 'admin' then raise exception 'Administrator required';end if;
  return to_jsonb(s);
 end if;
 u=sales_private.callhippo_role(o,a);
 if coalesce(u,'') not in ('admin','manager','rep') then raise exception 'Sales access required';end if;
 select * into c from sales_private.organizer where org=o;
 if operation='status' then
  return jsonb_build_object('connected',c.actor is not null,'enabled',coalesce(c.enabled,false),'closer',c.actor,
   'admin',u='admin','mine',a=c.actor,'zone',c.zone,'first',c.first_hour,'last',c.last_hour,
   'availability',case when a=c.actor then c.availability end,'address',case when u='admin' then c.address end);
 end if;
 if operation in ('start','connect','settings','disconnect') then
  if u<>'admin' or (c.actor is not null and a<>c.actor) then raise exception 'Organizer administrator required';end if;
  if operation='start' then
   delete from sales_private.calendar_login where expires<=now() or (org=o and actor=a);
   insert into sales_private.calendar_login values(payload->>'digest',o,a,payload->'verifier',now()+interval '10 minutes');
  elsif operation='connect' then
   insert into sales_private.organizer(org,actor,address,credential) values(o,a,payload->>'address',payload->'credential')
   on conflict(org) do update set credential=excluded.credential,enabled=false,updated=now()
    where organizer.actor=a and organizer.address=excluded.address;
   if not found then raise exception 'Organizer mismatch';end if;
  elsif operation='settings' then
   if not exists(select from pg_catalog.pg_timezone_names where name=payload->>'zone') then raise exception 'Check booking time zone';end if;
   update sales_private.organizer set first_hour=(payload->>'first')::int,last_hour=(payload->>'last')::int,zone=payload->>'zone',
   availability=nullif(payload->>'availability',''),enabled=(payload->>'enabled')::boolean,updated=now() where org=o and actor=a;
  else
   delete from sales_private.calendar_login where org=o;
   delete from sales_private.organizer where org=o and actor=a;
  end if;
  return '{}'::jsonb;
 end if;
 if c.actor is null or sales_private.callhippo_role(o,c.actor) is distinct from 'admin' then raise exception 'Connect the organizer first';end if;
 if operation='config' then
  if not c.enabled and a<>c.actor then raise exception 'Booking is paused';end if;
  return to_jsonb(c);
 end if;
 if operation='busy' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'start',starts,'end',ends,'move',change_start)) from sales_private.sales_meetings
   where org=o and closer=c.actor and state in ('pending','accepted') and (ends>now() or change_start>now())
   and (state='accepted' or hold_until is null or hold_until>now() or calendar_state='sending')),'[]');
 end if;
 if a<>c.actor then raise exception 'Only the organizer can send invitations';end if;
 select * into strict m from sales_private.sales_meetings where org=o and closer=a and id=(payload->>'meeting')::uuid for update;
 if m.revision is distinct from (payload->>'revision')::int or m.state not in ('pending','accepted') then raise exception 'Meeting changed. Refresh the schedule';end if;
 select * into strict r from public.sales_records where id=m.contact and organization_id=o;
 perform set_config('anka.calendar_write','authorized',true);
 if operation='reserve' then
  guest=lower(trim(payload->>'guest'));
  if not c.enabled or r.archived or sales_private.sales_stopped(o,r.id,r.details,'email') or sales_private.sales_declined(r.id)
   or nullif(guest,'') is null or not exists(select 1 from unnest(array[r.details->>'email',r.details->>'public_email',r.details->>'verified_email']) e where lower(trim(e))=guest)
   then raise exception 'Confirm an unrestricted contact email first';end if;
  if m.calendar_state='sending' and m.guest_email=guest and m.change_start is not distinct from (payload->>'start')::timestamptz then return to_jsonb(m);end if;
  start_at=(payload->>'start')::timestamptz;
  if start_at is null then
   if m.state<>'pending' or m.calendar_state is not null or m.invite<>'pending' or m.hold_until<=now() or m.starts<=now() then raise exception 'Choose a current pending request';end if;
  elsif m.state<>'accepted' or m.calendar_state is null or m.calendar_state='sending' or guest<>m.guest_email or start_at<=now() then raise exception 'Cannot move this meeting';end if;
  update sales_private.sales_meetings set guest_email=guest,calendar_state='sending',change_start=start_at,revision=revision+1 where id=m.id returning * into m;
 elsif operation='read' then
  return to_jsonb(m);
 elsif operation='finish' then
  if m.calendar_state is null then raise exception 'Unlinked meeting';end if;
  if payload->>'status'='cancelled' then
   update sales_private.sales_meetings set state='cancelled',calendar_state='cancelled',synced_at=now(),revision=revision+1,change_start=null where id=m.id returning * into m;
  else
   if (payload->>'status') not in ('accepted','declined','tentative','needsAction') or coalesce(payload->>'link','') !~ '^https://meet[.]google[.]com/[a-z-]+$'
   then raise exception 'Check Google event';end if;
   if m.state='pending' then
    insert into public.sales_activities(record_id,author_id,kind,occurred_at,summary,details)
     values(r.id,a,'Meeting',now(),'Meeting accepted · Google invitation sent',jsonb_build_object('meeting',m.id,'event','accept','booked_by',m.booked_by,'closer',a));
   end if;
   update sales_private.sales_meetings set state='accepted',accepted_at=coalesce(accepted_at,now()),hold_until=null,
    starts=(payload->>'start')::timestamptz,ends=(payload->>'end')::timestamptz,link=payload->>'link',change_start=null,
    invite=case when payload->>'status'='accepted' then 'confirmed' else 'sent' end,
    calendar_state=payload->>'status',synced_at=now(),revision=revision+1 where id=m.id returning * into m;
  end if;
 else raise exception 'Unknown calendar action';end if;
 return to_jsonb(m);
end $$;
revoke all on function public.sales_calendar_bridge(text,jsonb) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_calendar_bridge(text,jsonb) to service_role;

-- Feature stays closed until the release transaction snapshots the affected rows.
set local lock_timeout='5s';
create table private.staff_release(singleton boolean primary key default true check(singleton),enabled boolean not null default false,
  activated_at timestamptz,authorized_by uuid);
insert into private.staff_release default values;
create table private.staff_cohort(target uuid primary key,ticket uuid unique default gen_random_uuid(),expires timestamptz not null,
  address_digest bytea not null,paired_at timestamptz);
create table private.staff_requests(remote text primary key,nonce uuid unique not null,actor text not null,proof text,
  target uuid unique,created_at timestamptz not null default now(),state text not null default 'reserved' check(state in('reserved','invited','paired','review')));
create table private.staff_confirmations(target uuid primary key,remote text unique not null,link_stamp timestamptz not null,
  confirmation text not null,actor text not null,confirmed_at timestamptz not null default now());
alter table private.staff_confirmations enable row level security;
revoke all on private.staff_confirmations from public,anon,authenticated,anka_sales_only,anka_design_only;
create table private.staff_passes(digest bytea primary key,target uuid not null,sid uuid not null,remote text,
  expires timestamptz not null,consumed timestamptz,receipt uuid unique,accepted timestamptz);
create table private.staff_events(id bigint generated always as identity primary key,target uuid,action text not null,stamp timestamptz default now());
alter table private.staff_release enable row level security;
alter table private.staff_cohort enable row level security;
alter table private.staff_requests enable row level security;
alter table private.staff_passes enable row level security;
alter table private.staff_events enable row level security;
revoke all on private.staff_release,private.staff_cohort,private.staff_requests,private.staff_passes,private.staff_events
 from public,anon,authenticated,anka_sales_only,anka_design_only;
create function private.staff_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.staff_release r join public.organization_memberships m on m.user_id=r.authorized_by
  and m.role='system_owner' and m.organization_id=private.people_org() and m.member_kind='team' and m.status='active'
  join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) where r.enabled)
$$;
create or replace function public.people_sales_review() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare enabled_now boolean=private.staff_enabled();
begin
 if private.people_hrm_caller() is not true then raise insufficient_privilege;end if;
 return jsonb_build_object('enabled',enabled_now,'candidates',coalesce((
 select jsonb_agg(jsonb_build_object('target',r.target,'address',r.address,'ticket',case when enabled_now then c.ticket end))
 from private.people_reps() r left join private.staff_cohort c on c.target=r.target and c.address_digest=sha256(convert_to(r.address,'UTF8')) and c.paired_at is null and c.expires>now()
 where not exists(select from private.people_links l where l.source='hrm' and l.kind='account' and l.target=r.target)
 and (not enabled_now or c.target is not null)),'[]'::jsonb));
end $$;
-- Fixed, one-time receipt cross-checks authenticated account, current session and Sales grant.
create function public.people_hr_pass() returns text language plpgsql security definer set search_path='' as $$
declare who uuid=auth.uid(); sid uuid=(auth.jwt()->>'session_id')::uuid; pass text;
begin
 if not private.staff_enabled() or auth.jwt()->>'client_id' is not null or
  not exists(select from auth.sessions s where s.id=sid and s.user_id=who and (s.not_after is null or s.not_after>now()))
  or not exists(select from private.people_reps() r where r.target=who)
  or not (exists(select from private.people_links l where l.source='hrm' and l.kind='account' and l.target=who and l.remote is not null)
   or exists(select from private.staff_requests q where q.target=who and q.state='invited'))
 then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(who::text,3));
 delete from private.staff_passes where expires<now()-interval '5 minutes' or (target=who and consumed is null);
 pass:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into private.staff_passes(digest,target,sid,expires) values(sha256(convert_to(pass,'UTF8')),who,sid,now()+interval '45 seconds');
 return pass;
end $$;
create function public.people_sales_command(op text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare employee text=p->>'id'; who uuid; owner_uid uuid; address text; ticket uuid; code text; note private.staff_passes;
 req private.staff_requests; link private.people_links; event_id uuid; level_name text;
begin
 if private.people_hrm_caller() is not true then raise insufficient_privilege;end if;
 if op='ready' then return jsonb_build_object('enabled',private.staff_enabled()); end if;
 if not private.staff_enabled() or jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>2048 then raise insufficient_privilege;end if;
 select authorized_by into strict owner_uid from private.staff_release where enabled for share;
 perform from private.people_connectors where source='hrm' for update;
 if op='consume' then
  code:=p->>'code';
  if code is null or code!~'^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  update private.staff_passes set consumed=now(),receipt=gen_random_uuid()
    where digest=sha256(convert_to(code,'UTF8')) and expires>now() and consumed is null returning * into note;
  if not found or not exists(select from auth.sessions s where s.id=note.sid and s.user_id=note.target and (s.not_after is null or s.not_after>now()))
  then raise insufficient_privilege;end if;
  select r.address into strict address from private.people_reps() r where r.target=note.target;
  select * into link from private.people_links l where l.source='hrm' and l.kind='account' and l.target=note.target;
  select * into req from private.staff_requests q where q.target=note.target and q.state='invited';
  if link.target is not null and link.remote is null or link.remote is null and req.remote is null
    or req.remote is not null and exists(select from private.people_links l where l.source='hrm' and (l.target=note.target or l.remote=req.remote))
  then raise insufficient_privilege;end if;
  update private.staff_passes set remote=coalesce(link.remote,req.remote) where receipt=note.receipt;
  return jsonb_build_object('id',coalesce(link.remote,req.remote),'address',address,'proof',req.proof,'receipt',note.receipt,
   'confirmation',(select v.confirmation from private.staff_confirmations v where v.target=link.target and v.remote=link.remote and v.link_stamp=link.started));
 elsif op='accepted' then
  update private.staff_passes set accepted=now() where receipt=(p->>'receipt')::uuid and accepted is null
    and consumed>now()-interval '45 seconds' returning * into note;
  who:=note.target;
  if not found or not exists(select from private.people_reps() r where r.target=who) then raise insufficient_privilege; end if;
  update private.staff_requests set state='paired',proof=null where target=who and state='invited' and remote=note.remote returning remote into employee;
  if found then
   insert into private.people_links(source,kind,target,remote,actor) values('hrm','account',who,employee,owner_uid);
   insert into private.staff_events(target,action) values(who,'provisioned');
  elsif not exists(select from private.people_links l where l.source='hrm' and l.target=who and l.remote=note.remote and l.started<=note.consumed) then raise insufficient_privilege; end if;
  insert into private.staff_events(target,action) values(who,'accepted');
  return '{"ok":true}';
 end if;
 if employee is null or employee!~'^[1-9][0-9]{0,9}$' then raise insufficient_privilege; end if;
 if op='status' then
  select * into link from private.people_links l where l.source='hrm' and l.remote=employee;
  select * into req from private.staff_requests q where q.remote=employee;
  select i.access_level into level_name from sales_private.invitations i where i.user_id=link.target and i.organization_id=private.people_org();
  return jsonb_build_object('paired',link.remote is not null,'fresh',coalesce(link.observed>now()-interval '20 minutes',false),
   'accepted',exists(select from private.staff_events e where e.target=link.target and e.action='accepted' and e.stamp>=link.started),
   'access',coalesce(level_name,req.state,'none'));
 elsif op='verify' then
  select * into strict link from private.people_links l where l.source='hrm' and l.kind='account' and l.remote=employee for update;
  if coalesce(p->>'actor','')!~'^[1-9][0-9]{0,9}$' or coalesce(p->>'confirmation','')!~'^[0-9a-f]{64}$'
   or not exists(select from private.people_reps() r where r.target=link.target and r.address=p->>'address')
   or not exists(select from private.people_history h where h.action='paired' and h.kind='account' and h.target=link.target
     and h.source='hrm' and h.actor=link.actor and h.stamp>=link.started) then raise insufficient_privilege; end if;
  delete from private.staff_confirmations v where v.target=link.target or v.remote=employee;
  insert into private.staff_confirmations(target,remote,link_stamp,confirmation,actor)
    values(link.target,employee,link.started,p->>'confirmation',p->>'actor');
  insert into private.staff_events(target,action) values(link.target,'address_verified');
  return '{"result":"verified"}';
 elsif op='pair' then
  who:=(p->>'target')::uuid;
  update private.staff_cohort set paired_at=now() where target=who and address_digest=(select sha256(convert_to(r.address,'UTF8')) from private.people_reps() r where r.target=who) and staff_cohort.ticket=(p->>'ticket')::uuid and expires>now() and paired_at is null;
  if not found or not exists(select from private.people_reps() r where r.target=who)
    or exists(select from private.staff_requests q where q.remote=employee or q.target=who)
    or exists(select from sales_private.business_grants g where g.member=who and g.org=private.people_org() and cardinality(g.rights)>0)
  then raise insufficient_privilege;end if;
  insert into private.people_links(source,kind,target,remote,actor) values('hrm','account',who,employee,owner_uid);
  insert into private.staff_events(target,action) values(who,'verified');
  return '{"ok":true}';
 elsif op='reserve' then
  address:=lower(btrim(p->>'address'));
  if address is null or length(address)>254 or address!~'^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or coalesce(p->>'actor','')!~'^[1-9][0-9]{0,9}$' or (p?'proof' and coalesce(p->>'proof','')!~'^[a-f0-9]{64}$')
    or exists(select from private.people_links l where l.source='hrm' and l.remote=employee)
    or exists(select from auth.users u where lower(btrim(u.email))=address)
    or exists(select from private.staff_requests q where q.remote=employee)
  then raise insufficient_privilege;end if;
  insert into sales_private.invitations(organization_id,email,access_level,invited_by)
    values(private.people_org(),address,'rep',owner_uid) returning invitation_nonce into ticket;
  insert into private.staff_requests(remote,nonce,actor,proof) values(employee,ticket,p->>'actor',p->>'proof');
  return jsonb_build_object('nonce',ticket);
 elsif op='finish' then
  select * into strict req from private.staff_requests q where q.remote=employee and q.nonce=(p->>'nonce')::uuid for update;
  select i.user_id into strict who from sales_private.invitations i join auth.users u on u.id=i.user_id and u.raw_app_meta_data->>'workspace_scope'='sales'
   where i.organization_id=private.people_org() and i.invitation_nonce=req.nonce and i.access_level='rep' and i.email=lower(btrim(u.email));
  if who is distinct from (p->>'target')::uuid or req.state<>'reserved' then raise insufficient_privilege;end if;
  update private.staff_requests set target=who,state='invited' where remote=employee;
  insert into private.staff_events(target,action) values(who,'invited');
  return '{"result":"invited"}';
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function private.staff_enabled(),public.people_hr_pass(),public.people_sales_command(text,jsonb)
 from public,anon,authenticated,anka_sales_only,anka_design_only;
grant execute on function public.people_hr_pass() to anka_sales_only;
grant execute on function public.people_sales_command(text,jsonb) to anon;
-- Preserve ownership and meetings. An exit never chooses a replacement or auto-restores grants.
create function private.staff_lifecycle() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.source<>'hrm' or new.kind<>'account' or new.remote is null or new.observed is null
 or new.observed<now()-interval '20 minutes' or not private.staff_enabled() then return new;end if;
 if new.state->>'status' in ('suspended','inactive') or new.state->>'leaving'='completed' then
  if not exists(select from private.staff_cohort c where c.target=new.target and c.paired_at=new.started)
    and not exists(select from private.staff_requests r where r.target=new.target and r.remote=new.remote and r.state='paired')
    and not exists(select from private.staff_confirmations v where v.target=new.target and v.link_stamp=new.started) then return new;end if;
  update sales_private.invitations i set access_level='paused'
   where i.organization_id=private.people_org() and i.user_id=new.target and i.access_level='rep';
  if found then
   insert into private.staff_events(target,action) values(new.target,'exit_paused');
   delete from private.staff_passes where target=new.target;
  end if;
 elsif new.state->>'employment'='outside' and new.state is distinct from old.state then
  insert into private.staff_events(target,action) values(new.target,'review_dates');
 elsif new.state->>'manager' is distinct from old.state->>'manager' then
  insert into private.staff_events(target,action) values(new.target,'review_transfer');
 end if;
 return new;
end $$;
revoke all on function private.staff_lifecycle() from public,anon,authenticated,anka_sales_only,anka_design_only;
create trigger staff_lifecycle after update of state on private.people_links for each row execute function private.staff_lifecycle();
create function public.people_access_summary() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null or not exists(
  select from public.organization_memberships m join auth.users u on u.id=m.user_id where m.organization_id=private.people_org()
   and m.user_id=auth.uid() and m.member_kind='team' and m.role='system_owner' and m.status='active' and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=now()) and u.raw_app_meta_data->>'workspace_scope' is null) then raise insufficient_privilege;end if;
 return (select jsonb_build_object('enabled',private.staff_enabled(),'agents',count(*),
  'paired',count(l.remote),'fresh',count(*) filter(where l.remote is not null and l.observed>now()-interval '20 minutes'),
  'accepted',count(*) filter(where l.remote is not null and exists(select from private.staff_events e where e.target=l.target and e.action='accepted' and e.stamp>=l.started)),
  'unconfirmed',count(*) filter(where u.email_confirmed_at is null or u.last_sign_in_at is null),
  'setup', (select count(*) from private.staff_requests where state in ('reserved','review','invited')),
  'paused',(select count(*) from sales_private.invitations where organization_id=private.people_org() and access_level='paused'))
 from sales_private.invitations i join auth.users u on u.id=i.user_id and u.deleted_at is null
 left join private.people_links l on l.source='hrm' and l.kind='account' and l.target=i.user_id
 where i.organization_id=private.people_org() and i.access_level='rep');
end $$;
revoke all on function public.people_access_summary() from public,anon,authenticated,anka_sales_only,anka_design_only;
grant execute on function public.people_access_summary() to authenticated;

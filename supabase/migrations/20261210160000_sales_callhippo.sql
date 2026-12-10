create table if not exists public.sales_callhippo_connections (
  organization_id uuid primary key references public.organizations(id),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$')
);
create table if not exists public.sales_callhippo_receipts (
  organization_id uuid not null references public.sales_callhippo_connections(organization_id),
  call_sid text not null,
  received_at timestamptz not null default now(),
  activity_id uuid references public.sales_activities(id),
  outcome text not null default 'unmatched',
  primary key (organization_id,call_sid)
);
alter table public.sales_callhippo_connections enable row level security;
alter table public.sales_callhippo_receipts enable row level security;
revoke all on public.sales_callhippo_connections,public.sales_callhippo_receipts from public,anon,authenticated;

create or replace function public.sales_receive_callhippo(token_digest text,event jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  org uuid; agent uuid; contacts uuid[]; activity uuid; phone text; sid text;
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
  if not found then return true; end if;
  select u.id into agent from auth.users u join public.organization_memberships m on m.user_id=u.id
  left join public.sales_access a on a.user_id=u.id and a.organization_id=m.organization_id
  where m.organization_id=org and m.status='active' and m.member_kind='team' and lower(u.email)=lower(event->>'email')
    and (a.access_level='rep' or m.role in ('system_owner','operations_admin'));
  if agent is null or phone is null or phone !~ '^\+[1-9][0-9]{6,14}$' then return true; end if;
  select array_agg(r.id) into contacts from public.sales_records r where r.organization_id=org and r.kind='contact' and not r.archived
    and regexp_replace(r.details->>'phone','[ ().-]','','g')=phone;
  if cardinality(contacts) is distinct from 1 then return true; end if;
  if not exists(select from public.sales_records r where r.id=contacts[1] and (r.owner_id=agent or r.visibility='team' or exists(select from public.organization_memberships m where m.organization_id=org and m.user_id=agent and m.role in ('system_owner','operations_admin') and m.status='active' and m.member_kind='team'))) then return true; end if;
  activity=gen_random_uuid();
  insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
  values(activity,contacts[1],agent,'Call',at_time,'CallHippo · '||initcap(direction)||' · '||initcap(status),
    jsonb_strip_nulls(jsonb_build_object('source','CallHippo','outcome',status,'duration_seconds',seconds)));
  update public.sales_callhippo_receipts set activity_id=activity,outcome='logged' where organization_id=org and call_sid=sid;
  return true;
end $$;
revoke all on function public.sales_receive_callhippo(text,jsonb) from public,anon,authenticated;
grant execute on function public.sales_receive_callhippo(text,jsonb) to service_role;
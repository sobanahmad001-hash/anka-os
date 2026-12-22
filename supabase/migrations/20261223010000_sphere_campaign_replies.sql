begin;
set local lock_timeout='5s';

-- One dedicated campaign mailbox per active project. Never mirror a personal mailbox.
create table private.campaign_mailboxes(
 project_id uuid primary key references public.projects, sender text unique not null,
 validity bigint not null, last_uid bigint not null, seen_at timestamptz
);
create table private.campaign_subscribers(
 project_id uuid not null references public.projects, person uuid not null references sales_private.reach_people,
 segment text not null, proof text not null, consent_at timestamptz not null, recorded_by uuid not null references auth.users,
 primary key(project_id,person,segment)
);
create table sales_private.campaign_replies(
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects,
 uid bigint not null, campaign uuid references sales_private.reach_campaigns, peer text not null,
 subject text not null, body text not null, automatic boolean not null, received_at timestamptz not null default clock_timestamp(),
 resolved_at timestamptz, resolved_by uuid references auth.users, outcome text, unique(project_id,uid)
);
create index campaign_pending on sales_private.campaign_replies(project_id,peer) where resolved_at is null;
create index campaign_response on sales_private.campaign_replies(campaign);
alter table private.campaign_mailboxes enable row level security;
alter table private.campaign_subscribers enable row level security;
alter table sales_private.campaign_replies enable row level security;
revoke all on private.campaign_mailboxes,private.campaign_subscribers,sales_private.campaign_replies
 from public,authenticated,anon,anka_design_only,anka_sales_only,service_role;
alter table private.sphere_email_links add column segment text;

create or replace view private.sphere_destinations as
 select * from private.sphere_non_email_destinations
 union select project_id,'reach',md5(project_id::text||':'||sender)::uuid,sender from sales_private.reach_campaigns
 union select project_id,'reach',md5(project_id::text||':'||sender)::uuid,sender from private.campaign_mailboxes;

-- Reject a later attempt to reuse a campaign address as a private Sales mailbox.
create function private.campaign_mailbox_exclusive() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('campaign-inbox:'||lower(new.address),0));
 if exists(select from private.campaign_mailboxes where sender=lower(new.address))
 then raise exception 'Choose a personal mailbox instead of a campaign address.';end if;
 return new;
end $$;
revoke all on function private.campaign_mailbox_exclusive() from public,anon,authenticated,anka_sales_only,anka_design_only,service_role;
create trigger campaign_mailbox_exclusive before insert or update of address on sales_private.agent_mailboxes
 for each row execute function private.campaign_mailbox_exclusive();

-- Only the isolated inbox process may checkpoint UIDs. A UIDVALIDITY change requires operator review.
create function public.sphere_campaign_intake(p_project uuid,p_sender text,op text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare box private.campaign_mailboxes; org uuid; validity_id bigint:=(payload->>'validity')::bigint;
 n bigint:=(payload->>'uid')::bigint; addr text:=lower(trim(payload->>'peer')); candidates uuid[];
 subj text:=left(payload->>'subject',400); auto boolean:=coalesce((payload->>'automatic')::boolean,false);
begin
 select p.organization_id into strict org from public.projects p join public.organizations o on o.id=p.organization_id
 where p.id=p_project and p.archived_at is null and o.status='active' and p.status='active';
 perform pg_advisory_xact_lock(hashtextextended('campaign-inbox:'||p_sender,0));
 if coalesce(p_sender,'') !~ '^[a-z0-9._+%-]+@[a-z0-9.-]+[.][a-z]+$' or p_sender ~ '^no-?reply@'
    or exists(select from sales_private.agent_mailboxes where lower(address)=p_sender)
 then raise exception 'Use a dedicated campaign mailbox'; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0));
 if op='open' then
  insert into private.campaign_mailboxes(project_id,sender,validity,last_uid)
  values(p_project,p_sender,validity_id,(payload->>'baseline')::bigint) on conflict(project_id) do nothing;
 end if;
 select * into strict box from private.campaign_mailboxes where project_id=p_project and sender=p_sender for update;
 if validity_id is distinct from box.validity then raise exception 'Review UID validity'; end if;
 if op='open' then return jsonb_build_object('cursor',box.last_uid); end if;
 if n is null then raise invalid_parameter_value;end if;
 if op='message' then
  if n<=box.last_uid then return '{"duplicate":true}';end if;
  -- A matching address AND subject indicates a possible campaign, never a definitive identity.
  select array_agg(distinct c.id) into candidates from sales_private.reach_dispatches d
  join sales_private.reach_campaigns c on c.id=d.campaign_id and c.org_id=d.org_id and c.revision=d.revision
  join private.sphere_email_links l on l.campaign=c.id and l.project_id=p_project
  where c.project_id=p_project and c.org_id=org and c.sender=p_sender and addr=any(d.addresses)
    and lower(trim(c.subject))=lower(trim(regexp_replace(subj,'^(re:[[:space:]]*)+','','i')));
  insert into sales_private.campaign_replies(project_id,uid,campaign,peer,subject,body,automatic)
  values(p_project,n,case when cardinality(candidates)=1 then candidates[1] end,left(addr,255),subj,left(payload->>'body',16100),auto);
 elsif op='finish' then
  update private.campaign_mailboxes set seen_at=clock_timestamp() where project_id=p_project;
 else raise invalid_parameter_value;end if;
 update private.campaign_mailboxes set last_uid=greatest(last_uid,n) where project_id=p_project;
 return '{"ok":true}';
end $$;
revoke all on function public.sphere_campaign_intake(uuid,text,text,jsonb) from public,anon,authenticated,anka_sales_only,anka_design_only;
grant execute on function public.sphere_campaign_intake(uuid,text,text,jsonb) to service_role;

-- Live ownership instead of a stale copy. Duplicate or missing addresses stay manager-only.
create function public.sales_campaign_inbox(company uuid, action text default 'list', item uuid default null, page_no int default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); access_name text:=public.sales_role(company); manager boolean:=access_name in ('admin','manager');
 result jsonb; addr text;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or coalesce(auth.role(),'') not in ('authenticated','anka_sales_only')
    or coalesce(access_name,'') not in ('rep','manager','admin') or sales_private.callhippo_role(company,actor) is distinct from access_name
    or page_no is null or page_no not between 0 and 10000 then raise insufficient_privilege;end if;
 if action in ('resolve','unsubscribe') then perform pg_advisory_xact_lock(hashtextextended(company::text||':reach',0)); end if;
 with contacts as (
   select r.id,r.owner_id,lower(trim(coalesce(nullif(r.details->>'email',''),nullif(r.details->>'verified_email',''),r.details->>'public_email'))) peer
   from public.sales_records r where r.organization_id=company and r.kind='contact' and not r.archived
 ), matched as (
   select peer,(array_agg(id))[1] contact,(array_agg(owner_id))[1] owner_id from contacts group by peer having count(*)=1
 ), visible as (
   select r.id,r.peer,r.subject,r.automatic,r.received_at,r.resolved_at,r.outcome,p.name project,
     c.title campaign,m.contact,case when item is not null then r.body end body
   from sales_private.campaign_replies r join public.projects p on p.id=r.project_id
   left join matched m on m.peer=r.peer and r.peer<>''
   left join sales_private.reach_campaigns c on c.id=r.campaign and c.org_id=company and c.project_id=p.id
   where p.organization_id=company and (manager or m.owner_id=actor)
     and (case when item is not null then r.id=item when action='history' then r.resolved_at is not null else r.resolved_at is null end)
   order by r.received_at desc,r.id limit 21 offset page_no*20
 )
 select coalesce(jsonb_agg(to_jsonb(v) order by v.received_at desc,v.id),'[]') into result from visible v;
 if action in ('list','history') then return result;end if;
 if item is null or jsonb_array_length(result)<>1 or action is null or action not in ('resolve','unsubscribe') then raise insufficient_privilege;end if;
 addr:=result->0->>'peer';
 if action='unsubscribe' then
   if not manager or coalesce(addr,'')='' then raise insufficient_privilege;end if;
   update sales_private.reach_people set revoked_at=coalesce(revoked_at,now()) where org_id=company and address=addr;
   if not found then raise exception 'No subscriber matches. Review the sender manually.';end if;
 end if;
 update sales_private.campaign_replies set resolved_at=now(),resolved_by=actor,outcome=action where id=item and resolved_at is null;
 if not found then raise exception 'Already handled. Refresh the inbox.';end if;
 return '{"ok":true}';
end $$;
revoke all on function public.sales_campaign_inbox(uuid,text,uuid,int) from public,anon,service_role,anka_design_only;
grant execute on function public.sales_campaign_inbox(uuid,text,uuid,int) to authenticated,anka_sales_only;

-- Stop the former Sales compose/schedule API. Keep its historical read, cancellation and opt-out routes.
alter function public.sales_email_campaign(uuid,text,jsonb) set schema sales_private;
revoke all on function sales_private.sales_email_campaign(uuid,text,jsonb) from public,authenticated,anon,anka_sales_only,anka_design_only,service_role;
create function public.sales_email_campaign(org uuid, op text, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if op in ('calendar','cancel','unsubscribe','dashboard') and auth.jwt()->>'client_id' is null then
   return sales_private.sales_email_campaign(org,op,input);
 end if;
 raise exception 'Manage campaigns in Sphere Project Work.' using errcode='42501';
end $$;
revoke all on function public.sales_email_campaign(uuid,text,jsonb) from public,anon;
grant execute on function public.sales_email_campaign(uuid,text,jsonb) to authenticated,anka_sales_only;

create function private.campaign_service_active(p uuid,k text,s uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select from private.marketing_activity_details a
   join public.engagements e on e.id=a.engagement_id and e.project_id=a.project_id and e.organization_id=a.organization_id
   join public.engagement_services es on es.engagement_id=e.id and es.organization_id=e.organization_id
   join public.service_catalog sc on sc.id=es.service_id and sc.organization_id=es.organization_id
   where a.project_id=p and a.record_kind=k and a.record_id=s and a.channel='email'
   and e.status='active' and es.status='active' and sc.is_active and sc.department_id='marketing')
$$;
revoke all on function private.campaign_service_active(uuid,text,uuid) from public,anon,authenticated,anka_design_only,anka_sales_only,service_role;

-- A manager needs the exact existing sender grant. The active organization owner
-- may release from the project's dedicated mailbox without self-delegating.
create function private.campaign_allowed(p uuid, sender text, actor uuid, since_at timestamptz default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.campaign_mailboxes b join public.projects j on j.id=b.project_id
   join public.organizations o on o.id=j.organization_id and o.status='active'
   join public.organization_memberships m on m.organization_id=o.id and m.user_id=actor
   join auth.users u on u.id=actor
   where b.project_id=p and b.sender=$2 and j.status='active' and j.archived_at is null
   and m.member_kind='team' and m.status='active' and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
   and ((m.role='system_owner' and nullif(u.raw_app_meta_data->>'workspace_scope','') is null
     and (since_at is null or m.updated_at<since_at))
     or private.sphere_permitted(p,'reach',md5(p::text||':'||b.sender)::uuid,actor,since_at)))
$$;
revoke all on function private.campaign_allowed(uuid,text,uuid,timestamptz) from public,anon,authenticated,service_role,anka_sales_only,anka_design_only;

create function private.campaign_audience(p uuid,org uuid,segment_name text)
returns uuid[] language sql stable set search_path='' as $$
 select coalesce(array_agg(s.person order by s.person),'{}') from private.campaign_subscribers s
 join sales_private.reach_people r on r.id=s.person and r.org_id=org
 where s.project_id=p and s.segment=segment_name and s.consent_at<=now() and r.revoked_at is null and r.consent_at<=now()
 and not exists(select from sales_private.campaign_replies i where i.project_id=p and i.peer=r.address and i.resolved_at is null)
$$;
revoke all on function private.campaign_audience(uuid,uuid,text) from public,anon,authenticated,service_role,anka_sales_only,anka_design_only;

create or replace function private.sphere_email_current(c sales_private.reach_campaigns,l private.sphere_email_links) returns boolean
 language sql stable set search_path='' as $$
 select coalesce(c.id=l.campaign and c.revision=l.revision and c.project_id=l.project_id and c.approved_revision=c.revision
 and l.authorized_time=c.due_at and l.authorized_zone=c.zone and l.authorized_at is not null
 and private.campaign_service_active(l.project_id,l.kind,l.source)
 and l.version_id=private.sphere_email_version(l.project_id,l.kind,l.source)
 and private.campaign_allowed(c.project_id,c.sender,l.scheduler,l.authorized_at)
 and private.campaign_allowed(c.project_id,c.sender,c.approved_by,l.authorized_at)
 and exists(select from private.campaign_mailboxes b where b.project_id=c.project_id and b.seen_at>now()-interval '5 minutes')
 and c.audience <@ private.campaign_audience(c.project_id,c.org_id,l.segment)
 and exists(select from sales_private.reach_approvals a where a.campaign_id=c.id and a.revision=c.revision and a.approved_by=c.approved_by
    and a.snapshot=jsonb_build_object('sender',c.sender,'brand',l.brand,'subject',c.subject,'body',c.body,
     'addresses',sales_private.reach_eligible(c.org_id,c.audience),'project',c.project_id,'segment',l.segment))
 and c.body=(select body from private.work_content_versions where id=l.version_id and project_id=l.project_id),false)
$$;

-- Do not strand an in-flight legacy campaign or silently change an approved send.
do $$begin
 if exists(select from sales_private.reach_campaigns where state in ('scheduled','preparing','sending','unknown','approved','draft','blocked'))
 then raise exception 'Review outstanding legacy Reach campaigns before switching to Sphere.'; end if;
end $$;

create or replace function public.sphere_email(p_project uuid,p_kind text,p_source uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); org uuid; is_owner boolean; ver uuid; copy_text text; permitted boolean;
 c sales_private.reach_campaigns; l private.sphere_email_links; box private.campaign_mailboxes; worker timestamptz;
 zone_name text; planned timestamptz; selected uuid[]; addresses text[]; label text:=trim(p_input->>'segment');
 addr text; person_id uuid; consent_time timestamptz; proof text; report jsonb; total int;
begin
 select j.organization_id, (m.role='system_owner' and auth.role()='authenticated') into org,is_owner
 from public.projects j join public.organizations o on o.id=j.organization_id and o.status='active'
 join public.organization_memberships m on m.organization_id=o.id and m.user_id=actor and m.status='active' and m.member_kind='team'
 where j.id=p_project and j.archived_at is null and j.status='active' and
 ((m.role='system_owner' and auth.role()='authenticated') or (auth.role() in ('authenticated','anka_design_only')
   and exists(select from private.sphere_eligible_managers where project_id=p_project and user_id=actor)));
 if org is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 if p_action='calendar' then
   return (select coalesce(jsonb_agg(jsonb_build_object('kind',l1.kind,'source',l1.source,'state',z.state,'due',z.due_at,
      'replies',(select count(*) from sales_private.campaign_replies where campaign=z.id and not automatic))),'[]')
     from private.sphere_email_links l1 join sales_private.reach_campaigns z on z.id=l1.campaign and z.project_id=l1.project_id
     where l1.project_id=p_project and z.org_id=org);
 end if;
 if not exists(
 select from private.marketing_activity_details where project_id=p_project and organization_id=org and record_kind=p_kind and record_id=p_source and channel='email')
 then raise insufficient_privilege; end if;
 if p_action<>'read' then perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0)); end if;
 select * into box from private.campaign_mailboxes where project_id=p_project;
 select last_seen into worker from private.sphere_reach_heartbeat where org_id=org and branded;
 permitted:=private.campaign_allowed(p_project,box.sender,actor);
 ver:=private.sphere_email_version(p_project,p_kind,p_source);
 select body into copy_text from private.work_content_versions where id=ver and project_id=p_project;
 select * into l from private.sphere_email_links where project_id=p_project and kind=p_kind and source=p_source;
 select * into c from sales_private.reach_campaigns where id=l.campaign and org_id=org and project_id=p_project;
 if p_action='read' then
  return jsonb_build_object('version',ver,'copy',copy_text,'worker',worker,'inbox',box.seen_at,'sender',box.sender,
   'service',private.campaign_service_active(p_project,p_kind,p_source),'allowed',permitted,'owner',is_owner,'link',to_jsonb(l),
   'replies',(select count(*) from sales_private.campaign_replies where campaign=l.campaign and not automatic),
   'segments',(select coalesce(jsonb_agg(jsonb_build_object('name',s.segment,'size',cardinality(s.ids)) order by s.segment),'[]')
     from (select distinct segment,private.campaign_audience(p_project,org,segment) ids from private.campaign_subscribers where project_id=p_project) s),
   'campaign',case when c.id is not null then jsonb_build_object('id',c.id,'state',c.state,'revision',c.revision,'subject',c.subject,
     'body',c.body,'count',cardinality(c.audience),'sender',c.sender,'due',c.due_at,'reason',c.reason,'zone',c.zone) end);
 end if;
 if p_action in ('consent','unsubscribe') then
  if is_owner is not true then raise insufficient_privilege;end if;
  addr:=lower(trim(p_input->>'address'));
  if coalesce(addr,'') !~ '^[a-z0-9._+%-]+@[a-z0-9.-]+[.][a-z]+$' or length(addr)>254 then raise exception 'Check the address.';end if;
  if p_action='unsubscribe' then
    update sales_private.reach_people set revoked_at=coalesce(revoked_at,now()) where org_id=org and address=addr;
    if not found then raise exception 'No subscriber matches.';end if;
  else
    proof:=trim(p_input->>'evidence'); consent_time:=(p_input->>'consent_at')::timestamptz;
    if coalesce(length(proof),0) not between 3 and 1000 or consent_time is null or consent_time>now()
      or coalesce(length(label),0) not between 1 and 80 or label ~ '[[:cntrl:]]' then raise exception 'Document the list, permission and date.';end if;
    insert into sales_private.reach_people(org_id,address,evidence,consent_at,recorded_by) values(org,addr,proof,consent_time,actor)
       on conflict(org_id,address) do nothing;
    select id into person_id from sales_private.reach_people where org_id=org and address=addr and revoked_at is null;
    if not found then raise exception 'This address is suppressed.';end if;
    insert into private.campaign_subscribers values(p_project,person_id,label,proof,consent_time,actor) on conflict do nothing;
  end if;
 else
  if permitted is not true then raise insufficient_privilege;end if;
  if c.id is distinct from (p_input->>'campaign')::uuid or c.revision is distinct from (p_input->>'revision')::int
   then raise exception 'Refresh the current campaign revision.';end if;
  if p_action in ('save','approve','schedule') and (ver is null or ver is distinct from (p_input->>'version')::uuid
    or (p_action<>'save' and (l.version_id is distinct from ver or l.revision is distinct from c.revision or c.body is distinct from copy_text)))
    then raise exception 'Review the latest approved email copy.';end if;
  if p_action in ('approve','schedule') and not private.campaign_service_active(p_project,p_kind,p_source)
   then raise exception 'Activate Marketing for this engagement before release.';end if;
  if p_action='save' and (c.id is null or c.state in ('draft','approved','blocked','cancelled')) then
    if coalesce(length(trim(p_input->>'subject')),0) not between 1 and 240 or p_input->>'subject' ~ '[[:cntrl:]]'
      or coalesce(length(trim(p_input->>'brand')),0) not between 2 and 100 or p_input->>'brand' ~ '[[:cntrl:]]'
      then raise exception 'Check brand and subject.';end if;
    selected:=private.campaign_audience(p_project,org,label);
    if cardinality(selected) not between 1 and 500 or cardinality(selected) is distinct from (p_input->>'count')::int
      or cardinality(sales_private.reach_eligible(org,selected))<>cardinality(selected)
      then raise exception 'Review list changes, open replies and suppressed recipients. Choose 1–500 eligible subscribers.';end if;
    if c.id is null then
      insert into sales_private.reach_campaigns(id,org_id,project_id,title,sender,subject,body,audience,created_by)
      values(gen_random_uuid(),org,p_project,left(trim(p_input->>'subject'),180),box.sender,trim(p_input->>'subject'),copy_text,selected,actor)
      returning * into c;
    else
      update sales_private.reach_campaigns set revision=revision+1,state='draft',sender=box.sender,title=left(trim(p_input->>'subject'),180),
       subject=trim(p_input->>'subject'),body=copy_text,audience=selected,approved_revision=null,approved_by=null,due_at=null,zone=null,
       attempt=null,provider_id=null,reason=null,updated_at=clock_timestamp() where id=c.id returning * into c;
    end if;
    insert into private.sphere_email_links(campaign,project_id,kind,source,version_id,revision,brand,manager,segment)
    values(c.id,p_project,p_kind,p_source,ver,c.revision,trim(p_input->>'brand'),actor,label)
    on conflict(project_id,kind,source) do update set version_id=ver,revision=c.revision,brand=excluded.brand,segment=label,manager=actor,
      linked_at=clock_timestamp(),scheduler=null,authorized_at=null,authorized_time=null,authorized_zone=null;
  elsif p_action='approve' and c.state='draft' then
    addresses:=sales_private.reach_eligible(org,c.audience);
    if cardinality(addresses)<>cardinality(c.audience) or not (c.audience <@ private.campaign_audience(p_project,org,l.segment))
    then raise exception 'Review changes to the audience.'; end if;
    insert into sales_private.reach_approvals(campaign_id,revision,approved_by,snapshot)
     values(c.id,c.revision,actor,jsonb_build_object('sender',c.sender,'brand',l.brand,'subject',c.subject,'body',c.body,
       'addresses',addresses,'project',p_project,'segment',l.segment));
    update sales_private.reach_campaigns set state='approved',approved_revision=c.revision,approved_by=actor,updated_at=now() where id=c.id;
  elsif p_action='schedule' and c.state='approved' then
    if worker is null or worker<=now()-interval '5 minutes' or box.seen_at is null or box.seen_at<=now()-interval '5 minutes'
     then raise exception 'Check campaign delivery and the reply inbox.';end if;
    zone_name:=p_input->>'zone';
    if not exists(select from pg_timezone_names tz where tz.name=zone_name) then raise exception 'Choose a time zone.';end if;
    planned:=(p_input->>'local_time')::timestamp at time zone zone_name;
    if planned is null or not isfinite(planned) or planned<=now() or extract(isodow from planned at time zone 'America/Chicago')>5
      or planned at time zone zone_name<>(p_input->>'local_time')::timestamp then raise exception 'Choose a future sending weekday.';end if;
    update private.sphere_email_links set authorized_time=planned,authorized_zone=zone_name,authorized_at=clock_timestamp(),scheduler=actor where campaign=c.id;
    update sales_private.reach_campaigns set state='scheduled',due_at=planned,zone=zone_name,updated_at=clock_timestamp() where id=c.id;
  elsif p_action='cancel' and c.state in ('approved','scheduled','preparing') then
    update sales_private.reach_campaigns set state='cancelled',attempt=null,updated_at=clock_timestamp() where id=c.id;
  elsif p_action='verify' and c.state='accepted' and l.reviewed_at is null then
    total:=(p_input->>'delivered')::int+(p_input->>'bounced')::int;
    if (p_input->>'delivered')::int<0 or (p_input->>'bounced')::int<0 or total is distinct from cardinality(c.audience)
      or coalesce(length(trim(p_input->>'report')),0) not between 5 and 250 then raise exception 'Check report totals and reference.';end if;
    report:=jsonb_build_object('delivered',(p_input->>'delivered')::int,'bounced',(p_input->>'bounced')::int,'report',trim(p_input->>'report'));
    update private.sphere_email_links set outcomes=report,reviewed_at=clock_timestamp(),reviewed_by=actor where campaign=c.id;
  else raise exception 'Refresh and check campaign status.';end if;
 end if;
 return public.sphere_email(p_project,p_kind,p_source);
end $$;
revoke all on function public.sphere_email(uuid,text,uuid,text,jsonb) from public,anon,service_role,anka_sales_only;
grant execute on function public.sphere_email(uuid,text,uuid,text,jsonb) to authenticated,anka_design_only;
commit;

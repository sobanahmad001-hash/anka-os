-- Backwards-compatible release. Customer data stays in the original tables.
-- Preserve the exact previous definitions inside the private schema for recovery.
create table sales_private.lifecycle_baseline (
 signature text primary key, definition text not null, captured timestamptz default now()
);
alter table sales_private.lifecycle_baseline enable row level security;
revoke all on sales_private.lifecycle_baseline from public,anon,authenticated,anka_sales_only;
do $snapshot$
declare f record; source text;
begin
 for f in select * from (values
 ('public.sales_calendar_bridge(text, jsonb)','2b14c589c3d49a39ee45a23045cfd42f'),
 ('sales_private.sales_work_action(uuid, uuid, jsonb)','1dfc600285694d3a7c1feb4c63b93bea'),
 ('public.sales_business_team(uuid)','92d922d0f29f016b86ca9cc74ad61b82'),
 ('sales_private.calendar_guard()','28bf4f58b2741e7e263f17314aa7fb10'),
 ('sales_private.expire_calendar_holds()','375b75b429c236344a82bbb0bc7e7e3c'),
 ('sales_private.sales_work_board(uuid, uuid, boolean)','b3dc5bf391de532930b7652c7c196ccf'),
 ('sales_private.sales_delivery(text, uuid, jsonb)','ac59b06cb5b060a502b74f18b1648d7b')
 ) x(signature,source_hash) loop
  select prosrc into strict source from pg_proc where oid=f.signature::regprocedure;
  if md5(source)<>f.source_hash then raise exception 'Sales routine has changed %',f.signature; end if;
  insert into sales_private.lifecycle_baseline(signature,definition)
   values(f.signature,pg_get_functiondef(f.signature::regprocedure));
 end loop;
end $snapshot$;

-- Keep calendar delegation distinct from business management. Losing a business
-- grant also drops delegation. Restoring access requires an explicit new choice.
create table sales_private.calendar_delegates(
 org uuid not null, pipeline uuid not null, member uuid not null,
 granted_by uuid not null, granted_at timestamptz not null default now(),
 primary key(org,pipeline,member),
 foreign key(org,pipeline,member) references sales_private.business_grants(org,pipeline,member) on delete cascade
);
create table sales_private.calendar_actions(
 org uuid not null, pipeline uuid, member uuid not null, actor uuid,
 action text not null, meeting uuid, revision bigint, at timestamptz not null default clock_timestamp()
);
alter table sales_private.calendar_delegates enable row level security;
alter table sales_private.calendar_actions enable row level security;
revoke all on sales_private.calendar_delegates,sales_private.calendar_actions from public,anon,authenticated,anka_sales_only;

create function sales_private.drop_calendar_delegate() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if not ('manage'=any(new.rights)) then
  delete from sales_private.calendar_delegates d where d.org=new.org and d.pipeline=new.pipeline and d.member=new.member;
 end if;
 return null;
end $$;
revoke all on function sales_private.drop_calendar_delegate() from public,anon,authenticated,anka_sales_only;
create trigger remove_calendar_authority after update of rights on sales_private.business_grants
 for each row execute function sales_private.drop_calendar_delegate();

create function sales_private.log_calendar_delegate() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 insert into sales_private.calendar_actions(org,pipeline,member,actor,action)
 values(coalesce(new.org,old.org),coalesce(new.pipeline,old.pipeline),coalesce(new.member,old.member),
 coalesce(auth.uid(),new.granted_by),case when tg_op='DELETE' then 'revoke' else 'delegate' end);
 return null;
end $$;
revoke all on function sales_private.log_calendar_delegate() from public,anon,authenticated,anka_sales_only;
create trigger log_calendar_authority after insert or delete on sales_private.calendar_delegates
 for each row execute function sales_private.log_calendar_delegate();

create function public.sales_manager_permissions(company uuid,business uuid,member_id uuid,
 management boolean,invitations boolean,expected bigint)
 returns bigint language plpgsql security definer set search_path='' as $$
declare saved bigint;
begin
 if not coalesce(sales_private.business_admin(company),false)
    or sales_private.operator_role(company,member_id) is distinct from 'manager'
    or invitations is null or management is null or (invitations and not management)
 then raise insufficient_privilege;end if;
 saved=public.sales_save_business_access(company,business,member_id,
   case when management then array['manage'] else '{}'::text[] end,expected);
 if invitations then
  insert into sales_private.calendar_delegates(org,pipeline,member,granted_by)
  values(company,business,member_id,auth.uid()) on conflict do nothing;
 else
  delete from sales_private.calendar_delegates where org=company and pipeline=business and member=member_id;
 end if;
 return saved;
end $$;
revoke all on function public.sales_manager_permissions(uuid,uuid,uuid,boolean,boolean,bigint) from public,anon;
grant execute on function public.sales_manager_permissions(uuid,uuid,uuid,boolean,boolean,bigint) to authenticated,anka_sales_only;

-- A hold is temporary. The request survives with its original author, brief and time.
-- Releasing it does not reserve a slot or cancel the request.
create or replace function sales_private.expire_calendar_holds() returns void
 language sql security definer set search_path='' as $$
 update sales_private.sales_meetings set result='Hold released',revision=revision+1
 where state='pending' and calendar_state is null and hold_until<=now() and result is distinct from 'Hold released';
$$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='public.sales_business_team(uuid)';
 code=replace(code,$from$'rights',coalesce(g.rights,'{}')$from$,$to$'invitations',exists(select from sales_private.calendar_delegates cd where cd.org=$1 and cd.pipeline=p.id and cd.member=a.id),
    'rights',coalesce(g.rights,'{}')$to$);
 execute code;
end $upgrade$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='sales_private.calendar_guard()';
 code=replace(code,$from$and new.state='accepted' then$from$,$to$and new.calendar_state is null and new.state='accepted' then$to$);
 execute code;
end $upgrade$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='public.sales_calendar_bridge(text, jsonb)';
 code=replace(code,$from$guest text; start_at timestamptz;$from$,$to$guest text; start_at timestamptz;
 intent text=payload->>'intent'; delegates uuid[];$to$);
 code=replace(code,$from$if operation='status' then$from$,$to$select coalesce(array_agg(d.pipeline),'{}'::uuid[]) into delegates
 from sales_private.calendar_delegates d
 where d.org=o and d.member=a and u='manager'
 and 'manage'=any(sales_private.business_rights(o,d.pipeline,a));
 if operation='status' then$to$);
 code=replace(code,$from$'admin',u='admin'$from$,$to$'delegated',delegates,'admin',u='admin'$to$);
 code=replace(code,$from$if a<>c.actor then raise exception 'Only the organizer can send invitations';end if;
 select * into strict m from sales_private.sales_meetings where org=o and closer=a and id=(payload->>'meeting')::uuid for update;$from$,$to$select * into strict m from sales_private.sales_meetings where org=o and closer=c.actor and id=(payload->>'meeting')::uuid for update;
 if a<>c.actor then
  if not c.enabled or u<>'manager' or m.business_pipeline is null or not (m.business_pipeline=any(delegates))
     or coalesce(intent,'') not in ('invite','sync') or operation not in ('read','reserve','finish')
     or (operation='reserve' and (intent<>'invite' or payload->>'start' is not null))
     or (intent='invite' and (m.state<>'pending' or m.invite<>'pending' or m.change_start is not null))
     or (intent='sync' and (m.calendar_state is null or m.calendar_state='sending'))
  then raise insufficient_privilege;end if;
 end if;$to$);
 code=replace(code,$from$if not c.enabled or r.archived$from$,$to$if exists(select from sales_private.contact_inactivity ci where ci.contact=r.id and ci.restored_at is null)
     or not c.enabled or r.archived$to$);
 code=replace(code,$from$if m.calendar_state='sending' and m.guest_email=guest$from$,$to$if a<>c.actor and (m.ends-m.starts<>interval '30 minutes' or m.starts<=now()
      or extract(isodow from m.starts at time zone c.zone)>5
      or extract(hour from m.starts at time zone c.zone) not between c.first_hour and c.last_hour-1
      or extract(minute from m.starts at time zone c.zone) not in (0,30)
      or extract(second from m.starts at time zone c.zone)<>0) then raise exception 'Outside organizer hours';end if;
  if m.calendar_state='sending' and m.guest_email=guest$to$);
 code=replace(code,$from$or m.hold_until<=now() or m.starts<=now()$from$,$to$or (m.hold_until<=now() and intent is distinct from 'invite') or m.starts<=now()$to$);
 code=replace(code,$from$update sales_private.sales_meetings set guest_email=guest$from$,$to$insert into sales_private.calendar_actions(org,pipeline,member,actor,action,meeting,revision)
   values(o,m.business_pipeline,m.closer,a,case when start_at is null then 'approve' else 'reschedule' end,m.id,m.revision);
  update sales_private.sales_meetings set guest_email=guest$to$);
 code=replace(code,$from$'booked_by',m.booked_by,'closer',a$from$,$to$'booked_by',m.booked_by,'closer',m.closer,'sent_by',a$to$);
 execute code;
end $upgrade$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='sales_private.sales_work_action(uuid, uuid, jsonb)';
 code=replace(code,$from$or actor is distinct from m.closer or not ('handoff'=any(sales_private.business_rights(m.org,m.business_pipeline,actor)))$from$,$to$or actor is distinct from m.closer or not (sales_private.business_rights(m.org,m.business_pipeline,actor) && array['handoff','manage'])$to$);
 code=replace(code,$from$order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,stage_id),$from$,$to$order by s.position,s.id limit 1;
 elsif p->>'decision' in ('proposal','negotiation','nurture') then
  select s.id into stage from public.sales_stages s join public.sales_stages old on s.pipeline_id=old.pipeline_id
   join public.sales_records d on d.stage_id=old.id
   where d.id=m.deal and not s.retired and s.outcome='open'
    and lower(trim(s.name))=case when p->>'decision'='nurture' then 'qualified' else p->>'decision' end
   order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,stage,stage_id),$to$);
 code=replace(code,$from$s.outcome='open' and not s.retired order by s.position,s.id limit 1;$from$,$to$s.outcome='open' and not s.retired
   order by (lower(trim(s.name))='qualified') desc,s.position,s.id limit 1;$to$);
 code=replace(code,$from$if op='book' then scope_id=nullif(p->>'pipeline','')::uuid;end if;$from$,$to$if op='book' then scope_id=nullif(p->>'pipeline','')::uuid;end if;
 if scope_id is not null and access_name='manager' and not ('manage'=any(sales_private.business_rights(r.organization_id,scope_id,actor)))
 then raise insufficient_privilege;end if;$to$);
 code=replace(code,$from$scope_id=m.business_pipeline;$from$,$to$scope_id=m.business_pipeline;
 if scope_id is not null and access_name='manager' and not ('manage'=any(sales_private.business_rights(r.organization_id,scope_id,actor)))
 then raise insufficient_privilege;end if;$to$);
 code=replace(code,$from$if actor<>m.closer or m.revision$from$,$to$if access_name='manager' and m.business_pipeline is not null and not ('manage'=any(sales_private.business_rights(r.organization_id,m.business_pipeline,actor)))
 then raise insufficient_privilege;end if;
 if actor<>m.closer or m.revision$to$);
 code=replace(code,$from$state='pending',accepted_at=null,revision$from$,$to$state='pending',result=null,accepted_at=null,revision$to$);
 execute code;
end $upgrade$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='sales_private.sales_work_board(uuid, uuid, boolean)';
 code=replace(code,$from$select a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome$from$,$to$select a.kind,a.summary,a.occurred_at,sales_private.business_outcome(a.details) outcome$to$);
 code=replace(code,$from$w.at reply,w.channel reply_channel,$from$,$to$w.at reply,w.channel reply_channel,
 (select a.occurred_at from public.sales_activities a where a.record_id=r.id and a.kind in ('Call','Email','Text','SMS','LinkedIn','WhatsApp','Meeting')
  and coalesce(a.details->>'outcome','') not in ('missed','Missed call') order by a.occurred_at desc limit 1) last_contact,
 (select sales_private.business_outcome(a.details) from public.sales_activities a where a.record_id=r.id
  and a.kind in ('Call','Email','Text','SMS','WhatsApp','LinkedIn') and sales_private.business_outcome(a.details) is not null
  order by a.occurred_at desc,a.id limit 1) latest_outcome,$to$);
 code=replace(code,$from$'assignee',t.assignee_id,$from$,$to$'assignee',t.assignee_id,'promised_at',a.occurred_at,$to$);
 code=replace(code,$from$'name',d.name,'stage',s.name$from$,$to$'name',d.name,'stage',s.name,
 'returned',exists(select from sales_private.delivery_intake di where di.deal=d.id and di.org=$1 and di.return_reason is not null and di.accepted_at is null)$to$);
 code=replace(code,$from$'id',d.id,'owner',d.owner_id,'state',s.outcome$from$,$to$'id',d.id,'owner',d.owner_id,'state',s.outcome,'stage',s.name,'milestone',d.details->>'decision'$to$);
 execute code;
end $upgrade$;

do $upgrade$
declare code text;
begin
 select definition into strict code from sales_private.lifecycle_baseline where signature='sales_private.sales_delivery(text, uuid, jsonb)';
 code=replace(code,$from$newdeal uuid; note text;$from$,$to$newdeal uuid; nextstage uuid; note text;$to$);
 code=replace(code,$from$not in ('proposal','nurture','lost','won')$from$,$to$not in ('proposal','negotiation','nurture','lost','won')$to$);
 code=replace(code,$from$in ('proposal','nurture') and due is null$from$,$to$in ('proposal','negotiation','nurture') and due is null$to$);
 code=replace(code,$from$order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,stage_id),$from$,$to$order by s.position,s.id limit 1;
 else
 select s.id into nextstage from public.sales_stages s join public.sales_stages old on old.pipeline_id=s.pipeline_id
 where old.id=d.stage_id and not s.retired and s.outcome='open'
 and lower(trim(s.name))=case when input->>'decision'='nurture' then 'qualified' else input->>'decision' end
 order by s.position,s.id limit 1;
 end if;
 update public.sales_records set stage_id=coalesce(newdeal,nextstage,stage_id),$to$);
 code=replace(code,$from$then 'Follow up on proposal' else 'Review nurture'$from$,$to$then 'Follow up on proposal' when input->>'decision'='negotiation' then 'Continue negotiations' else 'Review nurture'$to$);
 execute code;
end $upgrade$;

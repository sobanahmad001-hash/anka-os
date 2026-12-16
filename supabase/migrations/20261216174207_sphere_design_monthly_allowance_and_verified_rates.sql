-- Operator-managed enrollment. The existing pilot remains separate.
create table private.designer_allowances (
 organization_id uuid references public.organizations(id),
 actor_id uuid references auth.users(id),
 project_ids uuid[] not null check(cardinality(project_ids)>0),
 started_at timestamptz not null default clock_timestamp(),
 enabled boolean not null default true,
 monthly_limit bigint not null check(monthly_limit between 1 and 10000000),
 primary key(organization_id,actor_id)
);
create table private.designer_month_spend (
 organization_id uuid, actor_id uuid, month_start date, committed bigint not null check(committed>0),
 primary key(organization_id,actor_id,month_start),
 foreign key(organization_id,actor_id) references private.designer_allowances
);
create table private.designer_price_checks (
 organization_id uuid references public.organizations(id), model text, request_id bigint unique,
 requested timestamptz not null, checked timestamptz, matched boolean,
 primary key(organization_id,model)
);
revoke all on private.designer_allowances,private.designer_month_spend,private.designer_price_checks from public,anon,authenticated,service_role,anka_design_only;
alter table private.designer_allowances enable row level security;
alter table private.designer_month_spend enable row level security;
alter table private.designer_price_checks enable row level security;
create function private.designer_month(at_time timestamptz) returns date language sql immutable set search_path='' as $q$
 select date_trunc('month',at_time at time zone 'America/New_York')::date
$q$;
create function private.designer_charge() returns trigger language plpgsql set search_path='' as $q$
declare a private.designer_allowances; cycle date;
begin
 if new.accepted_at is null or old.accepted_at is not null then return new;end if;
 select b.* into a from private.designer_allowances b join public.projects p on p.organization_id=b.organization_id
 where p.id=new.project_id and b.actor_id=new.actor_id for share of b;
 if not found then return new;end if;
 cycle:=private.designer_month(new.accepted_at);
 if not a.enabled or not (new.project_id=any(a.project_ids)) or new.created_at<a.started_at
   or new.expires_at<=new.accepted_at or private.designer_month(new.created_at)<>cycle
   or not new.budgeted_repeat or new.ceiling>a.monthly_limit
   or not private.project_designer_test_active(a.organization_id,new.actor_id,new.project_id)
 then raise exception 'Reopen the Workshop and get a new quote.';end if;
 insert into private.designer_month_spend as spent values(a.organization_id,new.actor_id,cycle,new.ceiling)
 on conflict(organization_id,actor_id,month_start) do update set committed=spent.committed+excluded.committed
 where spent.committed+excluded.committed<=a.monthly_limit;
 if not found then raise exception 'Monthly designer allowance exhausted.' using errcode='22003';end if;
 return new;
end;$q$;
create trigger designer_charge before update of accepted_at on private.project_designer_selections
 for each row execute function private.designer_charge();
revoke all on function private.designer_month(timestamptz), private.designer_charge() from public,anon,authenticated;
do $patch$ declare src text;begin
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='project_designer_test_active' and pronamespace='private'::regnamespace;
 if md5(src)<>'7285f1af58affec945422d34435a622a' then raise exception 'Review upstream changes to project_designer_test_active';end if;
 src:=replace(src,$was$select exists($was$,$now$select case when exists(select from private.designer_allowances where organization_id=p_org and actor_id=p_actor) then exists(
    select 1 from private.designer_allowances g
      join private.project_designer_workshops w on w.project_id=p_project and w.actor_id=g.actor_id and w.enabled
      join private.project_design_queue_members a on a.project_id=w.project_id and a.user_id=w.actor_id
      join public.projects p on p.id=w.project_id and p.organization_id=g.organization_id
      join public.organizations o on o.id=p.organization_id and o.status='active'
      join public.organization_memberships m on m.organization_id=p.organization_id and m.user_id=a.user_id
      join auth.users u on u.id=m.user_id
      join private.ai_execution_budget_limits l on l.organization_id=g.organization_id
      join private.design_media_test_budgets b on b.organization_id=g.organization_id
    where p_project=any(g.project_ids) and g.actor_id=p_actor and g.organization_id=p_org
      and g.enabled and g.started_at<=clock_timestamp()
      and p.archived_at is null and p.status='active'
      and m.status='active' and m.member_kind='team' and m.department_id='design' and m.role='contributor'
      and u.raw_app_meta_data->>'workspace_scope'='design' and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and l.spend_guard_mode='provider_managed' and b.state in ('estimated','verified')
      
    for share of g,w,a,p,o,m,u
  ) else exists($now$);
 src:=replace(src,$was$for share of g,w,a,p,o,m,u
  )
$function$$was$,$now$for share of g,w,a,p,o,m,u
  ) end
$function$$now$);
 execute src;end;$patch$;
do $patch$ declare src text;begin
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='project_designer_media' and pronamespace='public'::regnamespace;
 if md5(src)<>'da863914e08c749a70543d35343ac874' then raise exception 'Review upstream changes to project_designer_media';end if;
 src:=replace(src,$was$budget private.design_media_test_budgets;$was$,$now$monthly private.designer_allowances; budget private.design_media_test_budgets;$now$);
 src:=replace(src,$was$  if test_mode then
    select valid_until$was$,$now$  select * into monthly from private.designer_allowances where organization_id=org and actor_id=p_actor for share;
  if found then
    repeat_mode:=test_mode;
    ok:=test_mode;
    grant_end:=(private.designer_month(clock_timestamp())+interval '1 month') at time zone 'America/New_York';
    balance:=case when test_mode then monthly.monthly_limit-coalesce((select committed from private.designer_month_spend
      where actor_id=p_actor and organization_id=org and month_start=private.designer_month(clock_timestamp())),0) else 0 end;
  elsif test_mode then
    select valid_until$now$);
 src:=replace(src,$was$and r.unit_max_charge_microusd<=budget.limit_microusd-budget.consumed_microusd-budget.overage_microusd;$was$,$now$and r.unit_max_charge_microusd<=balance;$now$);
 src:=replace(src,$was$if sel.budgeted_repeat and not repeat_mode$was$,$now$if monthly.actor_id is not null and (not test_mode or sel.created_at<monthly.started_at or sel.expires_at<=clock_timestamp()) then raise insufficient_privilege;end if;
    if sel.budgeted_repeat and not repeat_mode$now$);
 execute src;end;$patch$;
do $patch$ declare src text;begin
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='project_designer_test_match' and pronamespace='private'::regnamespace;
 if md5(src)<>'ceb5d84e8b9b590ab45331f7d5eed5a8' then raise exception 'Review upstream changes to project_designer_test_match';end if;
 src:=replace(src,$was$declare target record;$was$,$now$declare monthly private.designer_allowances;target record;$now$);
 src:=replace(src,$was$  select s.project_id,s.kind$was$,$now$  select * into monthly from private.designer_allowances where organization_id=p_org and actor_id=p_actor for share;
  select s.project_id,s.kind$now$);
 src:=replace(src,$was$    join private.project_designer_test_grants g$was$,$now$    left join private.project_designer_test_grants g$now$);
 src:=replace(src,$was$s.created_at>=g.approved_at$was$,$now$s.created_at>=coalesce(monthly.started_at,g.approved_at)
      and (monthly.actor_id is null or (s.budgeted_repeat and private.designer_month(s.accepted_at)=private.designer_month(clock_timestamp())
       and exists(select from private.designer_month_spend d where d.organization_id=p_org and d.actor_id=p_actor
       and d.month_start=private.designer_month(s.accepted_at) and d.committed between s.ceiling and monthly.monthly_limit)))$now$);
 src:=replace(src,$was$for share of s,w,q,g$was$,$now$for share of s,w,q$now$);
 src:=replace(src,$was$or (select sum(s.ceiling)$was$,$now$or (monthly.actor_id is null and (select sum(s.ceiling)$now$);
 src:=replace(src,$was$least(target.cap_microusd,5000000)$was$,$now$least(target.cap_microusd,5000000))$now$);
 execute src;end;$patch$;
do $patch$ declare src text;begin
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='reserve_design_media_test_budget' and pronamespace='private'::regnamespace;
 if md5(src)<>'a924a8a3ce6a13a58586e6396f86a959' then raise exception 'Review upstream changes to reserve_design_media_test_budget';end if;
 src:=replace(src,$was$ -- Counter update$was$,$now$ -- Monthly selections have already reserved the entire verified amount atomically.
 if exists(select from private.designer_allowances a where a.actor_id=new.actor_id and a.organization_id=new.organization_id) then
   if not project_test then raise insufficient_privilege;end if;
   return new;
 end if;
 -- Counter update$now$);
 execute src;end;$patch$;
-- Check only the four reviewed public model pages. Never infer a new price.
create function private.designer_price_poll() returns void language plpgsql set search_path='' as $q$
declare o uuid;m text; r record; src text;
begin
 for o in select distinct organization_id from private.designer_allowances where enabled loop
  foreach m in array array['higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image','alibaba/wan-3.0/text-to-video','alibaba/wan-3.0/image-to-video'] loop
   select * into r from private.designer_price_checks where organization_id=o and model=m for update;
   if not found or r.requested<now()-interval '11 hours' then
    src:='https://open.higgsfield.ai/models/'||m||'/playground';
    insert into private.designer_price_checks values(o,m,net.http_get(url:=src,timeout_milliseconds:=15000),clock_timestamp(),null,null)
     on conflict(organization_id,model) do update set request_id=excluded.request_id,requested=excluded.requested,checked=null,matched=null;
   end if;
  end loop;
 end loop;
end;$q$;
create function private.designer_price_apply() returns void language plpgsql set search_path='' as $q$
declare r record; video boolean; aspect text; cfg jsonb; amount bigint; src text; who uuid; ok boolean;
begin
 for r in select c.*,n.status_code,n.content from private.designer_price_checks c join net._http_response n on n.id=c.request_id
  where c.checked is null and c.requested>now()-interval '30 minutes'
  and c.model in ('higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image','alibaba/wan-3.0/text-to-video','alibaba/wan-3.0/image-to-video') for update of c
 loop
  video:=r.model like 'alibaba/%';
  src:='https://open.higgsfield.ai/models/'||r.model||'/playground';
  ok:=coalesce(r.status_code=200 and strpos(r.content,case when video then '720p: $0.0750; 1080p: $0.1500. Total price = selected rate × output duration in seconds.' else 'Images cost $0.0032 each at 720p and $0.0057 each at 1080p.' end)>0,false);
  if ok then
   amount:=case when video then 375000 else 3200 end;
   foreach aspect in array array['16:9','9:16','1:1'] loop
    if video and aspect='1:1' then continue;end if;
    cfg:=jsonb_build_object('resolution','720p','aspect_ratio',aspect)||
     case when video then '{"duration":5,"generate_audio":false,"enable_thinking":false}'::jsonb
     else jsonb_build_object('enhance_prompt',r.model like '%image-to-image') end;
    select created_by into who from private.design_media_rates
     where organization_id=r.organization_id and provider='higgsfield' and model_id=r.model and settings=cfg
       and price_basis='verified' and unit_max_charge_microusd=amount and source_url=src
     order by created_at desc,id desc limit 1;
    if who is null then ok:=false; continue;end if;
    perform public.configure_design_media_rate(r.organization_id,who,'higgsfield',r.model,cfg,amount,src,r.requested,r.requested+interval '24 hours');
   end loop;
  end if;
  update private.designer_price_checks set checked=clock_timestamp(),matched=ok where request_id=r.request_id;
 end loop;
end;$q$;
revoke all on function private.designer_price_poll(),private.designer_price_apply() from public,anon,authenticated,service_role,anka_design_only;
select cron.schedule('designer-price-read','7 0,12 * * *','select private.designer_price_poll()');
select cron.schedule('designer-price-compare','10 0,12 * * *','select private.designer_price_apply()');

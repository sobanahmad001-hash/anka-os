-- One private company for this release. Provision its label separately.
create role anka_finance_only nologin noinherit;
grant anka_finance_only to authenticator;
grant usage on schema public,auth to anka_finance_only;
grant execute on function auth.uid() to anka_finance_only;

create table private.finance_company (
 singleton boolean primary key default true check(singleton),
 label text not null, owner_id uuid not null, enabled boolean not null default false);
create table private.finance_staff (
 address text primary key, ticket uuid unique default gen_random_uuid(), expires timestamptz default now()+interval '10 minutes',
 uid uuid unique, active boolean not null default true);
create table private.finance_periods (
 period text primary key, stage text not null default 'Draft', version int not null default 0,
 files jsonb not null default '[]', note text not null default '', submitted_by uuid, approved_by uuid);
create table private.finance_rules (
 kind text, merchant text, category text not null, primary key(kind,merchant));
create table private.finance_history (
 id bigint generated always as identity primary key, period text, actor uuid not null, action text not null,
 stamp timestamptz not null default now(), detail jsonb not null);
alter table private.finance_company enable row level security;
alter table private.finance_staff enable row level security;
alter table private.finance_periods enable row level security;
alter table private.finance_rules enable row level security;
alter table private.finance_history enable row level security;
revoke all on private.finance_company,private.finance_staff,private.finance_periods,private.finance_rules,private.finance_history
 from public,anon,authenticated,anka_sales_only,anka_design_only,anka_finance_only;

-- Preserve the exact previous hook and delegate every non-Finance login to it.
alter function public.hybrid_oauth_token_hook(jsonb) rename to hybrid_oauth_token_hook_before_finance;
create function public.hybrid_oauth_token_hook(event jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if event#>>'{claims,app_metadata,workspace_scope}'='finance' then
  if coalesce(event->>'client_id',event#>>'{claims,client_id}') is not null then raise insufficient_privilege; end if;
  return jsonb_set(event,'{claims,role}','"anka_finance_only"'::jsonb);
 end if;
 return public.hybrid_oauth_token_hook_before_finance(event);
end $$;
revoke all on function public.hybrid_oauth_token_hook(jsonb) from public,anon,authenticated;
grant execute on function public.hybrid_oauth_token_hook(jsonb) to supabase_auth_admin;

create function private.finance_bind() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.raw_user_meta_data ? 'finance_ticket' then
  if new.raw_app_meta_data->>'workspace_scope' is not null then raise insufficient_privilege; end if;
  update private.finance_staff set uid=new.id,ticket=null where address=lower(trim(new.email))
   and uid is null and active and expires>now() and ticket::text=new.raw_user_meta_data->>'finance_ticket'
   and exists(select from private.finance_company where enabled);
  if not found then raise insufficient_privilege; end if;
  new.raw_app_meta_data=coalesce(new.raw_app_meta_data,'{}'::jsonb)||'{"workspace_scope":"finance"}'::jsonb;
  new.role='anka_finance_only';
 elsif exists(select from private.finance_staff where address=lower(trim(new.email)) and active and uid is null and expires>now()) then
  raise exception 'Please use the invitation link';
 end if;
 return new;
end $$;
revoke all on function private.finance_bind() from public,anon,authenticated;
create trigger zz_finance_invite before insert on auth.users for each row execute function private.finance_bind();

create function public.finance_v1(op text, month_key text, expected integer, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<ledger>>
declare
 who uuid=auth.uid(); jwt jsonb=auth.jwt(); is_owner boolean=false; company private.finance_company;
 book private.finance_periods; files jsonb; item jsonb; movement jsonb; arr jsonb; entry jsonb;
 fi int; ri int; total bigint; amt bigint; part bigint; cat text; memo text=trim(coalesce(payload->>'note',''));
 address_in text=lower(trim(payload->>'address')); ticket_out uuid; detail jsonb='{}'; nm text; tag text; out_data jsonb;
begin
 if who is null or jwt ? 'client_id' or not exists(
  select from auth.sessions s join auth.users u on u.id=s.user_id
  where s.user_id=who and s.id=(jwt->>'session_id')::uuid and (s.not_after is null or s.not_after>now())
  and u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now())
 ) then raise insufficient_privilege; end if;
 select * into company from private.finance_company where enabled;
 if not found then raise exception 'Finance is not enabled'; end if;
 is_owner=coalesce(who=company.owner_id and jwt->>'role'='authenticated' and exists(
 select from public.organization_memberships where user_id=who and role='system_owner' and organization_id=private.people_org()
 and member_kind='team' and status='active'),false);
 if not is_owner then
  if jwt->>'role' is distinct from 'anka_finance_only' then raise insufficient_privilege; end if;
  perform 1 from private.finance_staff f join auth.users u on u.id=f.uid where f.uid=who and f.active
    and lower(u.email)=f.address and u.raw_app_meta_data->>'workspace_scope'='finance' for share of f;
  if not found then raise insufficient_privilege; end if;
 end if;
 if month_key is null or month_key !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' or length(memo)>600
   or payload is null or jsonb_typeof(payload)<>'object' or length(payload::text)>1200000 then raise exception 'Invalid period or request'; end if;
 if op in ('reserve','disable','restore') then
  if not is_owner then raise insufficient_privilege; end if;
  if address_in is null or length(address_in)>254 or address_in !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then raise exception 'Invalid address';end if;
  if op='reserve' then
   if exists(select from auth.users where lower(email)=address_in) then raise exception 'Use a dedicated email without an existing Anka login'; end if;
   insert into private.finance_staff(address) values(address_in) on conflict(address) do update
    set ticket=gen_random_uuid(),active=true,expires=now()+interval '10 minutes' where finance_staff.uid is null
    returning ticket into ticket_out;
   if not found then raise exception 'Account already registered'; end if;
  else
   update private.finance_staff set active=(op='restore'),ticket=null where address=address_in and (uid is not null or op='disable');
   if not found then raise exception 'Account unavailable'; end if;
  end if;
  insert into private.finance_history(actor,action,detail) values(who,op,jsonb_build_object('address',address_in));
  if op='reserve' then return jsonb_build_object('ticket',ticket_out); end if;
  op='read';
 end if;
 if op is null or op not in ('read','import','review','remove','submit','return','approve','forget') then raise insufficient_privilege; end if;
 if op<>'read' then
  insert into private.finance_periods(period) values(month_key) on conflict do nothing;
  select * into strict book from private.finance_periods where period=month_key for update;
  if expected is distinct from book.version then raise exception 'Month changed. Reload before editing.'; end if;
  files=book.files;
  if op in ('approve','return') then
   if not is_owner or book.stage<>'Submitted' then raise insufficient_privilege;end if;
   if op='return' and memo='' then raise exception 'Enter the correction needed';end if;
   book.stage=case when op='return' then 'Returned' else 'Approved' end;
   if op='approve' then book.approved_by=who; end if;
   book.note=memo;
  elsif book.stage not in ('Draft','Returned') then raise exception 'This month is locked';
  elsif op='import' then
   nm=trim(payload->>'account'); tag=payload->>'kind'; arr=payload->'rows';
   if coalesce(length(nm),0) not between 1 and 65 or coalesce(tag,'') not in ('Bank','Card')
     or coalesce(payload->>'hash','') !~ '^[a-f0-9]{64}$' or coalesce(length(payload->>'source'),0) not between 1 and 180
     or coalesce(payload->>'open','') !~ '^-?[0-9]{1,13}$' or coalesce(payload->>'close','') !~ '^-?[0-9]{1,13}$'
     or jsonb_typeof(arr) is distinct from 'array' or jsonb_array_length(arr) not between 1 and 2500
     or jsonb_array_length(files)>=40 then raise exception 'Invalid statement details';end if;
   if exists(select from jsonb_array_elements(files) x where x->>'hash'=payload->>'hash' and x->>'section'=coalesce(payload->>'section','')) then raise exception 'File section already imported';end if;
   item=jsonb_build_object('account',nm,'source',payload->>'source','kind',tag,'hash',payload->>'hash','section',left(coalesce(payload->>'section',''),60),
    'open',(payload->>'open')::bigint,'close',(payload->>'close')::bigint);
   detail=item; entry='[]'; total=0;
   for movement in select value from jsonb_array_elements(arr) loop
    if coalesce(movement->>'date','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' or
      abs((movement->>'date')::date-(month_key||'-01')::date)>62 or
      coalesce(length(trim(movement->>'label')),0) not between 1 and 220 or coalesce(movement->>'cents','') !~ '^-?[0-9]{1,12}$'
      or (movement->>'cents')::bigint=0 then raise exception 'Check date, description or amount'; end if;
    total=total+(movement->>'cents')::bigint;
    entry=entry||jsonb_build_array(jsonb_build_object('date',movement->>'date','label',trim(movement->>'label'),
      'cents',(movement->>'cents')::bigint,'ref',left(movement->>'ref',50)));
   end loop;
   if total+(item->>'open')::bigint<>(item->>'close')::bigint then raise exception 'Statement balance differs. Check the rows.';end if;
   files=files||jsonb_build_array(item||jsonb_build_object('rows',entry));
  elsif op='remove' then
   fi=(payload->>'file')::int;
   if fi is null or fi<0 or files->fi is null or memo='' then raise exception 'Choose a file and give a reason';end if;
   detail=files->fi; files=files-fi;
  elsif op='review' then
   fi=(payload->>'file')::int; ri=(payload->>'row')::int;
   movement=files->fi->'rows'->ri;
   if movement is null or fi<0 or ri<0 then raise exception 'Row unavailable';end if;
   cat=trim(payload->>'category');amt=(movement->>'cents')::bigint;part=(payload->>'portion')::bigint;
   if coalesce(length(cat),0) not between 1 and 65 or part is null or part<0 or part>abs(amt)
    or ((cat in ('Outside P&L','Duplicate','Question','Pending'))<>(part=0))
    or (cat='Receipts' and (amt<0 or files->fi->>'kind'<>'Bank' or coalesce(length(trim(payload->>'payer')),0) not between 1 and 100))
    or ((part<>abs(amt) or amt>0 or left(movement->>'date',7)<>month_key) and memo='') then
    raise exception 'Check allocation, payer and supporting note';end if;
   entry=movement||jsonb_build_object('category',cat,'portion',part,'note',memo,'payer',case when cat='Receipts' then trim(payload->>'payer') end);
   files=jsonb_set(files,array[fi::text,'rows',ri::text],entry);
   detail=jsonb_build_object('file',fi,'row',ri,'before',movement,'after',entry);
   if payload->>'learn'='true' then
    if part<>abs(amt) or amt>=0 or cat='Receipts' then raise exception 'Only whole charges can teach a rule';end if;
    insert into private.finance_rules values(files->fi->>'kind',lower(trim(movement->>'label')),cat)
      on conflict(kind,merchant) do update set category=excluded.category;
    detail=detail||'{"learned":true}'::jsonb;
   end if;
  elsif op='forget' then
   delete from private.finance_rules where merchant=payload->>'merchant' and kind=payload->>'kind';
   detail=jsonb_build_object('merchant',payload->>'merchant');
  elsif op='submit' then
   if jsonb_array_length(files)=0 or exists(select from jsonb_array_elements(files) f,
     jsonb_array_elements(f->'rows') r where coalesce(r->>'category','Pending') in ('Pending','Question')) then
    raise exception 'Resolve all questions and pending rows first'; end if;
   book.stage='Submitted';book.submitted_by=who;book.note=memo;
  end if;
  update private.finance_periods set files=ledger.files, stage=book.stage,version=book.version+1,note=book.note,
   submitted_by=book.submitted_by,approved_by=book.approved_by where period=month_key;
  insert into private.finance_history(period,actor,action,detail) values(month_key,who,op,detail||jsonb_build_object('note',memo));
 end if;
 select * into book from private.finance_periods where period=month_key;
 select jsonb_build_object('company',company.label,'owner',is_owner,'version',coalesce(book.version,0),'stage',coalesce(book.stage,'Draft'),
  'note',book.note,'files',coalesce(book.files,'[]'),'rules',coalesce((select jsonb_agg(to_jsonb(r)) from private.finance_rules r),'[]'),
  'periods',coalesce((select jsonb_agg(jsonb_build_object('month',period,'stage',stage) order by period desc) from private.finance_periods),'[]'),
  'staff',case when is_owner then coalesce((select jsonb_agg(jsonb_build_object('address',address,'active',active,'bound',uid is not null)) from private.finance_staff),'[]') end,
  'history',coalesce((select jsonb_agg(x) from (select stamp,action,case when actor=company.owner_id then 'Owner' else 'Accountant' end as by_role,
   h.detail->>'note' as note, coalesce(h.detail#>>'{after,label}',h.detail->>'account') as label,h.detail#>>'{after,category}' as category
   from private.finance_history h where h.period=month_key order by id desc limit 60)x),'[]')) into out_data;
 return out_data;
end $$;
revoke all on function public.finance_v1(text,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.finance_v1(text,text,integer,jsonb) to authenticated,anka_finance_only;
notify pgrst,'reload schema';

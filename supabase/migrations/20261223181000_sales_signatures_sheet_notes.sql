-- Personal signatures never enter shared contact metadata or a team mailbox profile.
create table sales_private.email_signatures(
 org uuid not null references public.organizations(id) on delete cascade,
 actor uuid not null references auth.users(id) on delete cascade,
 signature text not null check(length(signature) between 1 and 1500),
 primary key(org,actor)
);
alter table sales_private.email_signatures enable row level security;
revoke all on sales_private.email_signatures from public,anon,authenticated,anka_sales_only;
create function public.sales_personal_signature(org uuid,content text default null)
returns text language plpgsql security definer set search_path='' as $$
declare who uuid=auth.uid(); val text=btrim(content,E' \r\n\t');
begin
 perform sales_private.customer_role(org);
 if content is not null then
  if val='' then
   delete from sales_private.email_signatures s where s.org=$1 and s.actor=who;
  else
   insert into sales_private.email_signatures values(org,who,val)
    on conflict on constraint email_signatures_pkey do update set signature=excluded.signature;
  end if;
 end if;
 return coalesce((select s.signature from sales_private.email_signatures s where s.org=$1 and s.actor=who),'');
end $$;
revoke all on function public.sales_personal_signature(uuid,text) from public,anon;
grant execute on function public.sales_personal_signature(uuid,text) to authenticated,anka_sales_only;

-- Only called by role-checked import functions under the organization's intake lock.
create function sales_private.sheet_note(o uuid,cid uuid,body text) returns boolean
language plpgsql set search_path='' as $$
declare msg text=btrim(replace(body,E'\r\n',E'\n'),E' \r\n\t');
begin
 if nullif(msg,'') is null then return false;end if;
 if length(msg)>3000 then raise exception 'Notes exceed 3,000 characters'; end if;
 if exists(select from public.sales_activities a where a.record_id=cid and a.kind='Note'
    and btrim(replace(a.summary,E'\r\n',E'\n'),E' \r\n\t')=msg)
  or exists(select from public.sales_records r where r.id=cid and msg in (r.details->>'notes',r.details->>'brief'))
 then return false; end if;
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,summary,details)
 select gen_random_uuid(),r.id,auth.uid(),'Note',clock_timestamp(),msg,'{"source":"Sheet import"}'::jsonb
 from public.sales_records r where r.organization_id=o and r.id=cid and r.kind='contact' and not r.archived;
 return found;
end $$;
revoke all on function sales_private.sheet_note(uuid,uuid,text) from public,anon,authenticated,anka_sales_only;

-- Do not resolve by name, domain or shared company alone. Recheck ownership under row lock.
create function sales_private.sheet_match(o uuid,item jsonb,lvl text,business uuid)
returns text language plpgsql set search_path='' as $$
declare ids uuid[]; keys text[]=sales_private.sales_keys(item); c public.sales_records;
begin
 if coalesce(cardinality(keys),0)=0 then return 'review';end if;
 select array_agg(r.id) into ids from public.sales_records r where r.organization_id=o and r.kind='contact'
  and sales_private.sales_keys(r.details)&&keys;
 if ids is null then return 'new';end if;
 if cardinality(ids)<>1 then return 'review';end if;
 select * into c from public.sales_records r where r.id=ids[1] and r.organization_id=o and r.kind='contact'
  and not r.archived and (lvl in ('admin','manager') or (lvl='rep' and r.owner_id=auth.uid())) for update;
 if not found or not coalesce(keys<@sales_private.sales_keys(c.details),false)
   or sales_private.sales_declined(c.id)
   or sales_private.sales_stopped(o,c.id,c.details,'phone') or sales_private.sales_stopped(o,c.id,c.details,'email')
   or sales_private.sales_stopped(o,null,item,'phone') or sales_private.sales_stopped(o,null,item,'email')
   or (business is not null and lvl='rep' and not coalesce(sales_private.pipeline_assigned(o,business,c.id,auth.uid()),false))
 then return 'review'; end if;
 if sales_private.sheet_note(o,c.id,item->>'sheet_note') then return 'noted';end if;
 return 'unchanged';
end $$;
revoke all on function sales_private.sheet_match(uuid,jsonb,text,uuid) from public,anon,authenticated,anka_sales_only;

-- Only file uploads use this entry point. Explicit campaign links and manual intake stay unchanged.
create function public.sales_sheet_intake(org uuid,entries jsonb,business uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); item jsonb; action text; result jsonb; cid uuid;
 added int=0; noted int=0; skipped int=0; reasons jsonb='[]'; n int=0;
begin
 if business is not null and not coalesce(sales_private.campaign_access(org,business,auth.uid(),lvl),false)
 then raise insufficient_privilege; end if;
 if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 25
  or octet_length(entries::text)>200000 then raise exception 'Check import batch';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 for item in select value from jsonb_array_elements(entries) loop
  n=n+1;
  if jsonb_typeof(item)<>'object' or item ? 'target' or length(item->>'sheet_note')>3000 then raise invalid_parameter_value;end if;
  action=sales_private.sheet_match(org,item,lvl,business);
  if action='noted' then noted=noted+1;continue;end if;
  if action='new' and nullif(trim(item->>'name'),'') is not null then
   -- A weak campaign match must not attach a campaign to an existing record.
   if business is not null and exists(select from public.sales_records r where r.organization_id=$1 and r.kind='contact'
    and (sales_private.prospect_keys(r.details)&&sales_private.prospect_keys(item) or
     (nullif(trim(item->>'company'),'') is not null and lower(trim(coalesce(nullif(r.details->>'company_name',''),r.name)))=lower(trim(item->>'company')))))
   then action='review';
   else
    begin
     result=public.sales_contact_intake(org,jsonb_build_array(item-'sheet_note'));
     cid=(result->>'contact_id')::uuid;
     if cid is not null then
      if business is not null then
       result=public.sales_campaign_intake(org,business,jsonb_build_array(item-'sheet_note'));
       if (result->>'added')::int is distinct from 1 then raise sqlstate 'P7101';end if;
      end if;
      perform sales_private.sheet_note(org,cid,item->>'sheet_note');
      added=added+1;continue;
     end if;
     action='review';
    exception when sqlstate 'P7101' then action='review';
    end;
   end if;
  end if;
  skipped=skipped+1;
  reasons=reasons||jsonb_build_array(jsonb_build_object('row',n,'reason',case action
    when 'unchanged' then 'Existing contact · no new notes'
    when 'new' then 'Name or company required for new contacts'
    else 'Review duplicate, access or restriction' end));
 end loop;
 return jsonb_build_object('added',added,'noted',noted,'skipped',skipped,'reasons',reasons);
end $$;
revoke all on function public.sales_sheet_intake(uuid,jsonb,uuid) from public,anon;
grant execute on function public.sales_sheet_intake(uuid,jsonb,uuid) to authenticated,anka_sales_only;

-- Preserve the current role, suppression, evidence and retry checks in private lead staging.
-- Keep a staged note in the private person until assignment. Never assign from an import.
do $patch$
declare pool text=pg_get_functiondef('public.sales_prospect_action(uuid,uuid,text,jsonb,text)'::regprocedure);
 board text=pg_get_functiondef('public.sales_work_board(uuid,uuid)'::regprocedure);
begin
 if position('affected int=0;' in pool)=0 or position('if reason is null then
     insert into sales_private.prospects' in pool)=0 or position('''changed'',affected,' in pool)=0 or
 position('where a.record_id=r.id order by occurred_at desc limit 1) last_touch' in board)=0
 then raise exception 'Review Sales definitions before migrating';end if;
 pool=replace(pool,'affected int=0;','affected int=0; noted_count int=0;');
 pool=replace(pool,'if reason is null then
     insert into sales_private.prospects', $inject$if nullif(trim(item->>'sheet_note'),'') is not null and not sales_private.prospect_blocked(item) then
     if length(item->>'sheet_note')>3000 then raise invalid_parameter_value;end if;
     if reason='active' then
      if sales_private.sheet_match(org,d||jsonb_build_object('sheet_note',item->>'sheet_note'),sales_private.customer_role(org),null)='noted' then
       noted_count=noted_count+1;continue;
      end if;
     elsif reason is null then
      d=d||jsonb_build_object('notes',item->>'sheet_note');
     end if;
    end if;
    if reason is null then
     insert into sales_private.prospects$inject$);
 execute replace(pool,'''changed'',affected,','''changed'',affected,''noted'',noted_count,');
 -- Import metadata is visible in history but must not turn an untouched lead into a contacted lead.
 execute replace(board,'where a.record_id=r.id order by occurred_at desc limit 1) last_touch',
  'where a.record_id=r.id and (a.kind<>''Note'' or a.details->>''source'' is distinct from ''Sheet import'') order by occurred_at desc limit 1) last_touch');
end $patch$;
notify pgrst,'reload schema';

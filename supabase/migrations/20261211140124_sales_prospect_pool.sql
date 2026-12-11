-- No direct API access. Prospects only become sales_records after review and assignment.
create table sales_private.prospects (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations,
 batch uuid not null, label text not null, person jsonb not null, match_keys text[] not null,
 evidence jsonb not null, state text not null check(state in ('review','ready','blocked','assigned','hold','duplicate')),
 contact_id uuid unique references public.sales_records, revision integer not null default 1,
 history jsonb not null default '[]', created_at timestamptz not null default now()
);
create index prospects_batch on sales_private.prospects(org_id,batch);
create index prospects_match on sales_private.prospects using gin(match_keys);
create table sales_private.prospect_requests(
 org_id uuid not null, request_id uuid not null, actor uuid not null, fingerprint text not null, result jsonb not null,
 primary key(org_id,request_id)
);
alter table sales_private.prospects enable row level security;
alter table sales_private.prospect_requests enable row level security;
revoke all on sales_private.prospects,sales_private.prospect_requests from public,anon,authenticated,anka_sales_only;

create function sales_private.prospect_keys(d jsonb) returns text[]
language sql immutable security definer set search_path='' as $$
 select array_agg(distinct v) from (
 select 'p:'||coalesce(sales_private.call_number(x),nullif(regexp_replace(x,'[^0-9]','','g'),'')) v
 from unnest(array[d->>'phone',d->>'main_phone',d->>'direct_phone']) x where length(regexp_replace(x,'[^0-9]','','g'))>=7
 union all select 'e:'||nullif(lower(trim(x)),'') from unnest(array[d->>'email',d->>'public_email',d->>'verified_email']) x
 union all select 'l:'||nullif(regexp_replace(lower(d->>'license'),'[^a-z0-9]','','g'),'')
 union all select 'g:'||nullif(trim(d->>'place_id'),'')
 union all select 'w:'||host from (select split_part(regexp_replace(lower(trim(coalesce(nullif(d->>'website',''),d->>'company_website'))),'^(https?://)?(www[.])?',''), '/',1) host) s
 where host like '%.%' and host not in ('facebook.com','instagram.com','google.com','linkedin.com','yelp.com','sites.google.com','maps.google.com')
 ) keys where v is not null
$$;
create function sales_private.prospect_blocked(d jsonb) returns boolean language sql immutable set search_path='' as $$
 select exists(select from jsonb_each_text(d) where key in ('suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked')
 and lower(trim(value)) not in ('','no','false','0','none'))
$$;
-- Build a read-only key snapshot once per action rather than scanning the CRM per imported row.
create function sales_private.prospect_conflict(lookup jsonb, keys text[], except_id uuid) returns text
language sql immutable set search_path='' as $$
 select case max((a->>1)::int) when 3 then 'suppressed' when 2 then 'archived' when 1 then 'active' end
 from unnest(keys) k cross join lateral jsonb_array_elements(lookup->k) a
 where (a->>0)::uuid is distinct from except_id
$$;

create function public.sales_prospect_list(org uuid, batch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 if batch_id is null then
  return (select coalesce(jsonb_agg(b order by b.started desc),'[]') from
   (select batch,label,count(*) total,min(created_at) started from sales_private.prospects where org_id=org group by batch,label) b);
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'state',p.state,'revision',p.revision,
 'person',p.person,'evidence',p.evidence,'history',p.history,'owner',r.owner_id,'archived',r.archived)
 order by p.person->>'company',p.id),'[]') from sales_private.prospects p left join public.sales_records r on r.id=p.contact_id
 where p.org_id=org and p.batch=batch_id);
end $$;
revoke all on function public.sales_prospect_list(uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_prospect_list(uuid,uuid) to anka_sales_only;

create function public.sales_prospect_action(org uuid, request_id uuid, action text, items jsonb, label text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); prior sales_private.prospect_requests; lookup jsonb; p sales_private.prospects; rec public.sales_records;
 item jsonb; d jsonb; ev jsonb; keys text[]; hits uuid[]; reason text; fingerprint text; output jsonb; note jsonb;
 dest uuid; contact uuid; company uuid; old_owner uuid; firm text; title text; affected int=0; skipped jsonb='{}'; i int=0;
begin
 if public.sales_invited_role(org) is distinct from 'manager' then raise exception 'Sales manager required';end if;
 if request_id is null or action is null or action not in ('import','enrich','research','approve','suppress','assign','reassign')
 or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 1000
 or octet_length(items::text)>5000000 then raise exception 'Choose 1 to 1,000 prospects';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||'sales-b2b-intake',0));
 fingerprint=md5(jsonb_build_array(action,items,label)::text);
 select * into prior from sales_private.prospect_requests q where q.org_id=org and q.request_id=$2;
 if found then
  if prior.actor<>actor or prior.fingerprint<>fingerprint then raise exception 'Request changed';end if;
  return prior.result;
 end if;
 select coalesce(jsonb_object_agg(k,v),'{}') into lookup from (
  select k,jsonb_agg(jsonb_build_array(r.id,case when sales_private.prospect_blocked(r.details) then 3 when r.archived then 2 else 1 end)) v
  from public.sales_records r cross join lateral unnest(sales_private.prospect_keys(r.details)) k
  where r.organization_id=org and r.kind='contact' group by k
 ) snapshot;
 for item in select value from jsonb_array_elements(items) loop
  i=i+1;reason=null;old_owner=null;dest=null;company=null;
  note=jsonb_build_object('action',action,'actor',actor,'at',now());
  if action in ('import','enrich') then
   select coalesce(jsonb_object_agg(key,trim(value)),'{}') into d from jsonb_each_text(item)
   where nullif(trim(value),'') is not null and key in ('name','company','industry','category','review_group','hold_reason','listing_id','other_emails','license','licensee','license_status','permit','permit_date','website','place_id','city','address','owner','owner_source','main_phone','direct_phone','public_email','verified_email','verification_source','research','suppressed','do_not_call','do_not_contact','opt_out','dnc','unsubscribed','archived','suppression','blocked');
   if coalesce(item->>'source_url','') !~* '^https?://[^[:space:]/]+[^[:space:]]*$'
    or coalesce(item->>'source_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (item->>'source_date')::date>current_date
    or coalesce(item->>'source','') not in ('Apify','License','Permit','Anka','Hunter','Other')
    then raise exception 'Row % needs a source, URL and observation date',i;end if;
   if d ? 'owner' and coalesce(d->>'owner_source','') !~* '^https?://[^[:space:]]+$' then raise exception 'Row % needs independent owner evidence',i;end if;
   if d ? 'verified_email' and (coalesce(d->>'verification_source','') !~* '^https?://[^[:space:]]+$' or d->>'verified_email' !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then raise exception 'Row % needs email verification evidence',i;end if;
   if item->>'source'='Hunter' then
    if action<>'enrich' or d ? 'owner' then raise exception 'Hunter is only for selected email enrichment';end if;
    d=jsonb_strip_nulls(jsonb_build_object('verified_email',d->>'verified_email','verification_source',d->>'verification_source','public_email',d->>'public_email'));
   end if;
   ev=jsonb_build_object('source',item->>'source','url',item->>'source_url','date',item->>'source_date','facts',d);
   keys=sales_private.prospect_keys(d);
   if keys is null then raise exception 'Row % needs a phone, email, license, place ID or website',i;end if;
   select array_agg(z.id) into hits from sales_private.prospects z where z.org_id=org and z.match_keys && keys;
   reason=sales_private.prospect_conflict(lookup,keys,null);
   if action='import' then
    if coalesce(d->>'company',d->>'name') is null or coalesce(d->>'industry','') not in ('HVAC','U.S. Real Estate') then raise exception 'Row % needs a company or name and industry',i;end if;
    if hits is not null then reason=coalesce(reason,'pool');end if;
    if sales_private.prospect_blocked(item) then
      update sales_private.prospects z set state='blocked',revision=revision+1,history=history||jsonb_build_array(note||jsonb_build_object('action','suppression match'))
       where z.org_id=org and z.id=any(hits) and z.state in ('review','ready');
    end if;
    if reason is null then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(coalesce(nullif(trim(label),''),'Lead batch'),120),d,keys,jsonb_build_array(ev),
     case when sales_private.prospect_blocked(item) then 'blocked' when d->>'review_group'='Hold' then 'hold' else 'review' end,jsonb_build_array(note));
    elsif d ? 'listing_id' and not exists(select from sales_private.prospects z where z.org_id=org and z.person->>'listing_id'=d->>'listing_id') then
     insert into sales_private.prospects(org_id,batch,label,person,match_keys,evidence,state,history)
     values(org,$2,left(label,120),d||jsonb_build_object('hold_reason',reason||' match'),keys,jsonb_build_array(ev),'duplicate',jsonb_build_array(note));
    end if;
   else
    select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
    if p.revision is distinct from (item->>'revision')::int then raise exception 'Refresh the batch before enrichment';end if;
    if p.state not in ('review','ready') then reason='unavailable';
    elsif exists(select from unnest(hits) h where h<>p.id) then reason='ambiguous';
    elsif item->>'source'='Hunter' and (p.person ? 'verified_email' or (p.person ? 'public_email' and lower(coalesce(d->>'verified_email',''))<>lower(p.person->>'public_email'))) then reason='skip_verified_or_mismatch';
    elsif item->>'source'<>'Hunter' and not (keys && p.match_keys) then reason='no_match';
    elsif p.evidence @> jsonb_build_array(ev) then reason='duplicate_source';end if;
    if reason is null then
     d=d||(p.person-'brief');
     update sales_private.prospects set person=d,match_keys=sales_private.prospect_keys(d),evidence=evidence||jsonb_build_array(ev),
       state=case when sales_private.prospect_blocked(item) then 'blocked' else 'review' end,revision=revision+1,history=history||jsonb_build_array(note)
       where id=p.id;
    end if;
   end if;
   if reason is not null then skipped=jsonb_set(skipped,array[reason],to_jsonb(coalesce((skipped->>reason)::int,0)+1));continue;end if;
  else
   select * into strict p from sales_private.prospects z where z.org_id=org and z.id=(item->>'id')::uuid for update;
   if p.revision is distinct from (item->>'revision')::int then raise exception 'Batch changed. Refresh before continuing.';end if;
   d=p.person;
   if p.state in ('blocked','duplicate') or sales_private.prospect_blocked(d) then raise exception 'Suppressed prospect';end if;
   if action='suppress' then
    if p.contact_id is not null then raise exception 'Assigned contacts must be reviewed in CRM';end if;
    update sales_private.prospects set state='blocked',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   elsif action='research' then
    if p.state not in ('review','ready','hold') then raise exception 'Research unassigned leads only'; end if;
    update sales_private.prospects set person=d||jsonb_build_object('brief',concat_ws(' ',
      coalesce(d->>'company',d->>'name')||coalesce(' · '||(d->>'city'),'')||'.',
      'License on file: '||(d->>'license')||coalesce(' ('||(d->>'license_status')||')','')||'.',
      'Permit listed: '||(d->>'permit')||coalesce(' on '||(d->>'permit_date'),'')||'.',
      case when d ? 'owner' then 'Owner evidence attached for '||(d->>'owner')||'.' else 'Owner unconfirmed. Ask who oversees operations.' end,
      d->>'research',
      case when d->>'industry'='HVAC' then 'Ask how dispatch tracks callbacks and warranty visits.' else 'Ask how new inquiries are assigned and followed up.' end)),
      history=history||jsonb_build_array(note),revision=revision+1 where id=p.id;
   elsif action='approve' then
    if p.state not in ('review','hold') or coalesce(d->>'main_phone',d->>'direct_phone',d->>'verified_email',d->>'public_email') is null
     or sales_private.prospect_conflict(lookup,p.match_keys,null) is not null then raise exception 'Review needs a reachable, unique prospect';end if;
    update sales_private.prospects set state='ready',revision=revision+1,history=history||jsonb_build_array(note) where id=p.id;
   else
    dest=(item->>'agent')::uuid;
    if not exists(select from sales_private.invitations a where a.organization_id=org and a.user_id=dest and a.access_level='rep')
    then raise exception 'Choose a Sales agent with access';end if;
    if sales_private.prospect_conflict(lookup,p.match_keys,p.contact_id) is not null then raise exception 'Contact conflict. Review again.';end if;
    firm=d->>'company';title=coalesce(d->>'name',d->>'owner',firm);
    if action='assign' then
     if p.state<>'ready' or p.contact_id is not null then raise exception 'Approve each unassigned prospect first';end if;
     insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',title,dest,d||jsonb_strip_nulls(jsonb_build_object('phone',coalesce(d->>'direct_phone',d->>'main_phone'),
      'email',coalesce(d->>'verified_email',d->>'public_email'),'company_name',firm,'company_website',d->>'website','prospect_sources',p.evidence)))
      returning id into contact;
    else
     if p.state<>'assigned' then raise exception 'Only assigned leads can move';end if;
     select * into strict rec from public.sales_records where id=p.contact_id and organization_id=org and kind='contact' for update;
     if rec.archived or sales_private.prospect_blocked(rec.details) or rec.owner_id is distinct from (item->>'owner')::uuid or rec.owner_id=dest
      then raise exception 'Owner changed, archived, suppressed or already assigned';end if;
     contact=rec.id;old_owner=rec.owner_id;
     update public.sales_records set owner_id=dest where id=contact;
     update public.sales_tasks set assignee_id=dest where record_id=contact and assignee_id=old_owner and completed_at is null;
     delete from public.sales_relations where record_id=contact and relation='company';
    end if;
    if firm is not null then
     select r.id into company from public.sales_records r where r.organization_id=org and r.kind='company'
      and r.owner_id=dest and not r.archived and lower(trim(r.name))=lower(trim(firm)) order by r.created_at limit 1;
     if company is null then
      insert into public.sales_records(organization_id,kind,name,owner_id,details)
       values(org,'company',firm,dest,jsonb_strip_nulls(jsonb_build_object('industry',d->>'industry','website',d->>'website'))) returning id into company;
     end if;
     insert into public.sales_relations(record_id,related_id,relation) values(contact,company,'company');
    end if;
    update sales_private.prospects set state='assigned',revision=revision+1,contact_id=contact,
     history=history||jsonb_build_array(note||jsonb_build_object('from',old_owner,'to',dest)) where id=p.id;
   end if;
  end if;
  affected=affected+1;
 end loop;
 output=jsonb_build_object('changed',affected,'skipped',skipped,'request',request_id);
 insert into sales_private.prospect_requests values(org,request_id,actor,fingerprint,output);
 return output;
end $$;
revoke all on function public.sales_prospect_action(uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.sales_prospect_action(uuid,uuid,text,jsonb,text) to anka_sales_only;

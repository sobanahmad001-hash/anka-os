CREATE OR REPLACE FUNCTION public.sales_prospect_list(org uuid, batch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('anka_sales_only','authenticated')
 or (public.sales_invited_role(org) is distinct from 'manager' and public.sales_role(org) is distinct from 'manager' and (public.sales_role(org) is distinct from 'admin' or public.has_organization_role(org,array['system_owner']) is not true)) then raise exception 'Sales manager required';end if;
 if batch_id is null then
  return (select coalesce(jsonb_agg(b order by b.started desc),'[]') from
   (select batch,label,count(*) total,count(*) filter(where state='review') waiting,count(*) filter(where state='ready') approved,min(created_at) started from sales_private.prospects where org_id=org group by batch,label) b);
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'state',p.state,'revision',p.revision,
 'intel',(select jsonb_build_object('state',i.state,'report',i.report,'ai_state',i.ai_state,'hunter',i.hunter_result,'checked',i.finished)
 from sales_private.intel i where i.org=$1 and i.subject=p.id and i.fingerprint=sales_private.intel_key(p.person) limit 1),'restriction',case when sales_private.sales_stopped($1,p.contact_id,p.person,'phone') then 'Restricted'
 when sales_private.call_number(coalesce(nullif(trim(p.person->>'main_phone'),''),p.person->>'direct_phone')) is null then 'Check number' end,'person',p.person,'evidence',p.evidence,'history',p.history,'owner',r.owner_id,'archived',r.archived)
 order by p.person->>'company',p.id),'[]') from sales_private.prospects p left join public.sales_records r on r.id=p.contact_id
 where p.org_id=org and p.batch=batch_id);
end $function$;

CREATE OR REPLACE FUNCTION public.sales_team_roster(org uuid)
 RETURNS TABLE(agent_id uuid, agent_name text, email text, status text, added bigint, assigned bigint, calls bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('anka_sales_only','authenticated')
 or (public.sales_invited_role(org) is distinct from 'manager' and public.sales_role(org) is distinct from 'manager' and (public.sales_role(org) is distinct from 'admin' or public.has_organization_role(org,array['system_owner']) is not true)) then raise exception 'Sales manager required';end if;
 return query
 with roster as (
  select i.user_id,i.email as address,i.access_level
  from sales_private.invitations i where i.organization_id=org and i.access_level in ('rep','paused')
   and (i.user_id is not null or i.expires_at>now())
  union all
  select a.user_id,u.email::text,'member' from public.sales_access a
   join public.organization_memberships m using(organization_id,user_id)
   join auth.users u on u.id=a.user_id
   where a.organization_id=org and a.access_level='rep' and m.status='active' and m.member_kind='team'
    and not exists(select from sales_private.invitations i where i.user_id=a.user_id)
 ), contacts as (
  select r.created_by,r.owner_id from public.sales_records r
   where r.organization_id=org and r.kind='contact' and not r.archived
 ), logged as (
  select x.author_id,count(*) as n from public.sales_activities x
   join public.sales_records r on r.id=x.record_id
   where r.organization_id=org and r.kind='contact' and x.kind='Call' group by x.author_id
 )
 select t.user_id,coalesce(nullif(trim(p.full_name),''),split_part(t.address,'@',1))::text,t.address,
  case when t.access_level='paused' then 'paused' when t.access_level='member' then 'organization'
       when t.user_id is null then 'reserved' when u.last_sign_in_at is null then 'invited' else 'active' end,
  coalesce(c.n,0),coalesce(o.n,0),coalesce(l.n,0)
 from roster t left join auth.users u on u.id=t.user_id left join public.profiles p on p.id=t.user_id
 left join (select created_by,count(*) n from contacts group by created_by) c on c.created_by=t.user_id
 left join (select owner_id,count(*) n from contacts group by owner_id) o on o.owner_id=t.user_id
 left join logged l on l.author_id=t.user_id order by 2,3;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_prospect_action(org uuid, request_id uuid, action text, items jsonb, label text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid(); prior sales_private.prospect_requests; lookup jsonb; p sales_private.prospects; rec public.sales_records;
 item jsonb; d jsonb; ev jsonb; keys text[]; hits uuid[]; reason text; fingerprint text; output jsonb; note jsonb;
 dest uuid; contact uuid; company uuid; old_owner uuid; firm text; title text; affected int=0; skipped jsonb='{}'; i int=0;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or coalesce(auth.jwt()->>'role','') not in ('anka_sales_only','authenticated')
 or (public.sales_invited_role(org) is distinct from 'manager' and public.sales_role(org) is distinct from 'manager' and (public.sales_role(org) is distinct from 'admin' or public.has_organization_role(org,array['system_owner']) is not true)) then raise exception 'Sales manager required';end if;
 if public.sales_invited_role(org) is distinct from 'manager' and action not in ('approve','assign','reassign') then raise insufficient_privilege;end if;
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
    if action='assign' and (sales_private.sales_stopped(org,null,d,'phone') or sales_private.call_number(coalesce(nullif(trim(d->>'main_phone'),''),d->>'direct_phone')) is null)
     then raise exception 'Check calling restrictions and phone before assigning';end if;
    if action='assign' then
     if p.state<>'ready' or p.contact_id is not null then raise exception 'Approve each unassigned prospect first';end if;
     insert into public.sales_records(organization_id,kind,name,owner_id,details)
      values(org,'contact',title,dest,d||jsonb_strip_nulls(jsonb_build_object('phone',coalesce(nullif(trim(d->>'main_phone'),''),d->>'direct_phone'),
      'email',coalesce(nullif(trim(d->>'public_email'),''),d->>'verified_email'),'company_name',firm,'company_website',d->>'website','prospect_sources',p.evidence)))
      returning id into contact;
     -- Reviewed assignments should be available for the current shift.
     insert into public.sales_tasks(record_id,assignee_id,title,due_at,work_type)
      select contact,dest,'Initial call',now(),'first' where not exists(select from public.sales_tasks st where st.record_id=contact and st.completed_at is null);
     update public.sales_tasks st set due_at=now() where st.record_id=contact and st.work_type='first' and st.completed_at is null;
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
end $function$;

grant execute on function public.sales_prospect_list(uuid,uuid),public.sales_team_roster(uuid),public.sales_prospect_action(uuid,uuid,text,jsonb,text) to authenticated;

-- Reuse the query plan when a queue checks hundreds of contacts. Same key
-- expression and SECURITY DEFINER boundary as the prospect pool migration.
create or replace function sales_private.prospect_keys(d jsonb) returns text[]
language plpgsql immutable security definer set search_path='' as $$
begin
 return (
 select array_agg(distinct v) from (
 select 'p:'||coalesce(sales_private.call_number(x),nullif(regexp_replace(x,'[^0-9]','','g'),'')) v
 from unnest(array[d->>'phone',d->>'main_phone',d->>'direct_phone']) x where length(regexp_replace(x,'[^0-9]','','g'))>=7
 union all select 'e:'||nullif(lower(trim(x)),'') from unnest(array[d->>'email',d->>'public_email',d->>'verified_email']) x
 union all select 'l:'||nullif(regexp_replace(lower(d->>'license'),'[^a-z0-9]','','g'),'')
 union all select 'g:'||nullif(trim(d->>'place_id'),'')
 union all select 'w:'||host from (select split_part(regexp_replace(lower(trim(coalesce(nullif(d->>'website',''),d->>'company_website'))),'^(https?://)?(www[.])?',''), '/',1) host) s
 where host like '%.%' and host not in ('facebook.com','instagram.com','google.com','linkedin.com','yelp.com','sites.google.com','maps.google.com')
 ) keys where v is not null
 );
end
$$;

-- A prospect can link to just one contact and contact_id is unique.
-- Look up the two possible research subjects through intel's primary key.
-- Keep the org/fingerprint, visibility and ordering checks of both reads.
do $patch$
declare
 board text=pg_get_functiondef('public.sales_work_board(uuid,uuid)'::regprocedure);
 old_card constant text=$old$(i.subject=r.id or i.subject in (select pr.id from sales_private.prospects pr where pr.org_id=r.organization_id and pr.contact_id=r.id))$old$;
 new_card constant text=$new$i.subject=any(array[r.id,(select pr.id from sales_private.prospects pr where pr.org_id=r.organization_id and pr.contact_id=r.id)])$new$;
 old_funnel constant text=$old$(i.subject=r.id or i.subject in(select pr.id from sales_private.prospects pr where pr.contact_id=r.id))$old$;
 new_funnel constant text=$new$i.subject=any(array[r.id,(select pr.id from sales_private.prospects pr where pr.contact_id=r.id)])$new$;
begin
 if array_length(string_to_array(board,old_card),1) is distinct from 2
    or array_length(string_to_array(board,old_funnel),1) is distinct from 2 then
   raise exception 'Unexpected Sales board definition. Review both research lookups.';
 end if;
 execute replace(replace(board,old_card,new_card),old_funnel,new_funnel);
end $patch$;

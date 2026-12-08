create function public.sales_bulk_update(org uuid,ids uuid[],new_owner uuid,tag text) returns void language plpgsql security invoker set search_path='' as $$
declare r public.sales_records;updated integer=0;tags text[];
begin
 if cardinality(ids) not between 1 and 100 or (new_owner is null and nullif(trim(tag),'') is null) then raise exception 'Select records and specify an update';end if;
 if new_owner is not null and not public.sales_admin(org) then raise exception 'Administrator required to reassign records';end if;
 for r in select * from public.sales_records where organization_id=org and id=any(ids) order by id for update loop
 if not public.sales_can_edit(r.id) then raise exception 'Record is read only';end if;
 tags=regexp_split_to_array(nullif(trim(r.details->>'tags'),''),'\s*,\s*');
 if nullif(trim(tag),'') is not null and not(trim(tag)=any(coalesce(tags,array[]::text[]))) then tags=array_append(tags,trim(tag));end if;
 update public.sales_records set owner_id=coalesce(new_owner,owner_id),details=case when tag is null then details else jsonb_set(details,'{tags}',to_jsonb(array_to_string(tags,', '))) end where id=r.id;
 updated=updated+1;
 end loop;
 if updated<>cardinality(ids) then raise exception 'Selection changed. Refresh the list.';end if;
end $$;
revoke all on function public.sales_bulk_update(uuid,uuid[],uuid,text) from public,anon;
grant execute on function public.sales_bulk_update(uuid,uuid[],uuid,text) to authenticated;

create table public.sales_import_rows(
 organization_id uuid not null references public.organizations(id),user_id uuid not null default auth.uid(),
 file_key text not null check(length(file_key)=64),row_number integer not null check(row_number>0),
 record_id uuid not null references public.sales_records(id),primary key(organization_id,user_id,file_key,row_number)
);
alter table public.sales_import_rows enable row level security;
revoke all on public.sales_import_rows from public,anon,authenticated;
create function public.sales_import_row(org uuid,record_kind text,file_key text,row_number integer,record_name text,fields jsonb,company uuid,contact uuid,allow_duplicate boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved uuid;actor uuid=auth.uid();permission text=public.sales_role(org);
begin
 if permission is null or permission not in ('admin','rep') then raise exception 'Sales write access required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||actor::text||file_key||row_number::text,0));
 select i.record_id into saved from public.sales_import_rows i where i.organization_id=org and i.user_id=actor and i.file_key=sales_import_row.file_key and i.row_number=sales_import_row.row_number;
 if found then return jsonb_build_object('status','already imported');end if;
 if not coalesce(allow_duplicate,false) and exists(select from public.sales_records r where r.organization_id=org and r.kind=record_kind and lower(trim(r.name))=lower(trim(record_name)) and (permission='admin' or r.owner_id=actor or r.visibility='team')) then return jsonb_build_object('status','possible duplicate');end if;
 if company is not null and (record_kind not in ('contact','deal') or not exists(select from public.sales_records r where r.id=company and r.kind='company' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Company link unavailable';end if;
 if contact is not null and (record_kind<>'deal' or not exists(select from public.sales_records r where r.id=contact and r.kind='contact' and r.organization_id=org and (permission='admin' or r.owner_id=actor or r.visibility='team'))) then raise exception 'Contact link unavailable';end if;
 insert into public.sales_records(organization_id,kind,name,details,owner_id) values(org,record_kind,record_name,fields,actor) returning id into saved;
 if company is not null then insert into public.sales_relations values(saved,company,'company');end if;
 if contact is not null then insert into public.sales_relations values(saved,contact,'contact');end if;
 insert into public.sales_import_rows values(org,actor,file_key,row_number,saved);
 return jsonb_build_object('status','imported');
end $$;
revoke all on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) from public,anon;
grant execute on function public.sales_import_row(uuid,text,text,integer,text,jsonb,uuid,uuid,boolean) to authenticated;

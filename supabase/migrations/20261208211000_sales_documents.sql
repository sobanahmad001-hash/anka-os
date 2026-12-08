-- Private objects use a visible record UUID as their first path segment.
insert into storage.buckets(id,name,public,file_size_limit) values('sales-documents','sales-documents',false,20971520);
create function public.sales_document_record(path text) returns uuid language sql immutable set search_path='' as $$
 select case when split_part(path,'/',1) ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then split_part(path,'/',1)::uuid end
$$;
create policy sales_document_read on storage.objects for select to authenticated using(bucket_id='sales-documents' and exists(select from public.sales_records where id=public.sales_document_record(name)));
create policy sales_document_write on storage.objects for insert to authenticated with check(bucket_id='sales-documents' and public.sales_can_edit(public.sales_document_record(name)));
create table public.sales_document_links(
 id uuid primary key default gen_random_uuid(),record_id uuid not null references public.sales_records(id),
 title text not null check(length(trim(title)) between 1 and 240),url text not null check(url~*'^https?://'),
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid()
);
alter table public.sales_document_links enable row level security;
revoke all on public.sales_document_links from public,anon,authenticated;
grant select,insert(record_id,title,url) on public.sales_document_links to authenticated;
create policy sales_document_link_read on public.sales_document_links for select to authenticated using(exists(select from public.sales_records where id=record_id));
create policy sales_document_link_add on public.sales_document_links for insert to authenticated with check(public.sales_can_edit(record_id));

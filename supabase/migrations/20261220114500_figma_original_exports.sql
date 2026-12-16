-- Originals are immutable, content addressed, and read only by the authenticated
-- project-figma function after project and inventory authorization.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('figma-original-exports','figma-original-exports',false,10485760,array['image/png']);
create policy figma_originals_service_only on storage.objects as restrictive
for all to public using (bucket_id <> 'figma-original-exports')
with check (bucket_id <> 'figma-original-exports');

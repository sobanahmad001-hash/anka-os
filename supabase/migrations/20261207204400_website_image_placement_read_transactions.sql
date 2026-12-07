begin;
set local lock_timeout='5s';

-- PostgREST starts a read-only transaction for STABLE RPCs. Shared project
-- authorization locks its membership rows, including on read-only operations.
alter function public.website_design_generated_image_placements(uuid,uuid,uuid,uuid,text) volatile;
alter function public.website_design_image_placements(uuid,uuid,uuid,uuid,text) volatile;

notify pgrst,'reload schema';
commit;

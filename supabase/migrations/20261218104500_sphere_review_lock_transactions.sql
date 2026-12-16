-- Supabase RPC uses a read-only transaction for STABLE functions. Both
-- POST endpoints invoke private.n1c_require_scope via the existing authority
-- checks, which lock active organization and membership rows FOR SHARE.
-- Keep those checks, function bodies, ownership and grants intact.
set local lock_timeout = '3s';
alter function public.get_deliverable_version_capabilities(uuid, uuid) volatile;
alter function public.list_deliverable_reviewer_candidates(uuid, uuid) volatile;
notify pgrst, 'reload schema';

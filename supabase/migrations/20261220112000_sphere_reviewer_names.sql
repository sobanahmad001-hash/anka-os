begin;
set local lock_timeout='5s';
-- Profiles has no email column. Keep the existing eligibility and membership
-- checks and fall back to a stable ID when the display name is blank.
do $patch$
declare
 fn text:=pg_get_functiondef('public.list_deliverable_reviewer_candidates(uuid,uuid)'::regprocedure);
 old_label text:='coalesce(profile.full_name,profile.email,m.user_id::text)';
 new_label text:=$label$coalesce(nullif(btrim(profile.full_name),''),m.user_id::text)$label$;
begin
 if strpos(fn,old_label)>0 then
   execute replace(fn,old_label,new_label);
 elsif strpos(fn,new_label)=0 then
   raise exception 'Unexpected reviewer name projection';
 end if;
end;$patch$;
commit;

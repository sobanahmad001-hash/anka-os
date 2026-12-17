-- The restricted design session must reach the manager flow before its
-- per-project role checks can run. Keep all other route and token checks intact.
do $patch$
declare
 f text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:='''/rpc/sphere_production''';
 route text:='''/rpc/sphere_manager_flow''';
begin
 if strpos(f,route)=0 then
   if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Check manager API routes';end if;
   execute replace(f,anchor,anchor||','||route);
 end if;
end;$patch$;

-- Exercise the same pre-request function as the API. Restore the calling
-- transaction's settings even when this file runs inside another transaction.
do $verify$
declare
 oldclaims text:=current_setting('request.jwt.claims',true);
 oldpath text:=current_setting('request.path',true);
begin
 perform set_config('request.jwt.claims','{"role":"anka_design_only"}',true);
 perform set_config('request.path','/rpc/sphere_manager_flow',true);
 perform public.hybrid_oauth_api_guard();
 begin
   perform public.sphere_manager_flow(gen_random_uuid());
   raise exception 'Missing identity reached manager data';
 exception when insufficient_privilege then null;end;
 perform set_config('request.path','/rpc/sphere_manager_flow_extra',true);
 begin
   perform public.hybrid_oauth_api_guard();
   raise exception 'Unlisted path allowed';
 exception when insufficient_privilege then null;end;
 perform set_config('request.path','/rpc/sphere_manager_flow',true);
 perform set_config('request.jwt.claims','{"role":"anka_design_only","client_id":"test"}',true);
 begin
   perform public.hybrid_oauth_api_guard();
   raise exception 'OAuth client reached the manager route';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims',coalesce(oldclaims,''),true);
 perform set_config('request.path',coalesce(oldpath,''),true);
end;$verify$;

-- A superseded design can remove delivery data from the card while a
-- publication is still outstanding. Return page IDs only, scoped to this
-- manager's project, without exposing provider requests or receipts.
do $holds$
declare
 f text:=pg_get_functiondef('public.sphere_manager_flow(uuid,text,jsonb)'::regprocedure);
 anchor text:='return st||jsonb_build_object(''catalog'',catalog,';
begin
 if strpos(f,'''releaseHolds''')>0 then return;end if;
 if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Manager flow response changed';end if;
 execute replace(f,anchor,anchor||$add$
     'releaseHolds',coalesce((select jsonb_agg(distinct page->>'page_id')
      from private.website_publication_targets t join private.website_publication_reviews w on w.target_id=t.id
      join private.website_publication_commands c on c.review_id=w.id
      left join private.website_publication_results res on res.command_id=c.id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(w.snapshot->'pages')='array' then w.snapshot->'pages' else '[]'::jsonb end) page
      where t.organization_id=o and t.project_id=p_project and page->>'page_id' is not null
        and (res.outcome is null or res.outcome='unresolved')),'[]'),
$add$);
end;$holds$;
notify pgrst,'reload schema';

-- Use current reference versions for new private manager chat turns too.
-- Do not treat a recorded M5 as current after its copy or design was replaced.
do $context$
declare
 f text:=pg_get_functiondef('private.sphere_manager_context(uuid)'::regprocedure);
 anchor text:=$target$when l.active->'tracks'?'website' and not l.decisions?'5' then 'M5 · Review reference designs'$target$;
begin
 if strpos(f,'M5 · Reference approval is outdated')>0 then return;end if;
 if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Manager context changed';end if;
 execute replace(f,anchor,anchor||$stale$
 when l.active->'tracks'?'website' and
  (l.decisions#>'{5,models}' is distinct from private.production_models(p,l.active->'models')
   or not coalesce(private.production_models(p,l.active->'models') ?& array(select jsonb_array_elements_text(l.active->'models')),false))
 then 'M5 · Reference approval is outdated. Review the current reference copy and linked designs, then reapprove M5 before page batches. Writing can continue where the assignment has no dependency. Hold other page designs until M5.'
$stale$);
end;$context$;

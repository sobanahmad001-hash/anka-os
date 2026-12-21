-- Keep preview and save identical, including stage bindings and website scope
-- options. Build both from the same planner body with only setup input changed.
do $patch$
declare
  preview regprocedure := 'private.build_combined_service_plan(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure;
  actual regprocedure := 'private.build_service_project_plan(uuid,uuid,uuid,jsonb)'::regprocedure;
  apply_fn regprocedure := 'public.apply_project_delivery_setup(uuid,uuid,uuid,text,jsonb,uuid,jsonb,text)'::regprocedure;
  old_body text := (select prosrc from pg_proc where oid=preview);
  actual_body text := (select prosrc from pg_proc where oid=actual);
  expected text;
  ddl text;
begin
  if md5(old_body)<>'ddb8a9d69bfa16f91590b9aef61691c9'
     or md5(actual_body)<>'fd6e29884a7d1ed79a7bafa6d156cd20'
     or (select md5(prosrc) from pg_proc where oid=apply_fn)<>'172077b1b3ea16625605a8a59082ad84'
  then raise exception 'Unexpected project setup version'; end if;

  expected:=replace(actual_body,'setup:=private.website_plan_setup(p_org,p_project,p_engagement);','setup:=p_setup;');
  if expected=actual_body or strpos(expected,'website_scope_options')=0 or strpos(expected,'stage_bindings')=0
    then raise exception 'Expected service plan fields not found'; end if;
  execute replace(pg_get_functiondef(preview),old_body,expected);
  if (select prosrc from pg_proc where oid=preview) is distinct from expected then
    raise exception 'Preview planner mismatch'; end if;

  -- A changed user review requires a fresh proposal. It cannot succeed on
  -- automatic transaction retry. Preserve both checks and the rollback.
  ddl:=pg_get_functiondef(apply_fn);
  if regexp_count(ddl,'errcode=''40001''')<>2 then raise exception 'Unexpected setup errors';end if;
  execute replace(ddl,'errcode=''40001''','errcode=''22023''');
end
$patch$;

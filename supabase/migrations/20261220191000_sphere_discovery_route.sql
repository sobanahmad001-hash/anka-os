-- Permit the plan RPC through the restricted workspace pre-request check.
-- sphere_production still requires an authorized manager for the exact project.
do $patch$
declare f text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
begin
 if strpos(f,'''/rpc/sphere_production''')>0 then return;end if;
 if cardinality(string_to_array(f,'''/rpc/sphere_plan'''))<>2 then raise exception 'Check workspace allowlist';end if;
 execute replace(f,'''/rpc/sphere_plan''','''/rpc/sphere_plan'',''/rpc/sphere_production''');
end;$patch$;

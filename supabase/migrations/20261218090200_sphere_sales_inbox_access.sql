-- Team sessions can only read their own manager inbox and accept their own handoffs.
-- Keep both project eligibility checks in Sales and preserve other RPC restrictions.
do $migration$
declare
  delivery text := pg_get_functiondef('public.sales_delivery(text,uuid,jsonb)'::regprocedure);
  guard text := pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
  anchor text := 'if op=''inbox'' then';
  restriction text := $limit$if auth.role()='anka_design_only' and (op is null or op not in ('inbox','accept')) then
   raise insufficient_privilege;
 end if;
 $limit$;
begin
  if position(anchor in delivery)=0 or
    (select count(*) from regexp_matches(delivery,'i[.]receiver=actor','g'))<2 or
    (select count(*) from regexp_matches(delivery,'private[.]sphere_eligible_managers','g'))<2 or
    position('auth.jwt()->>''client_id'' is not null' in delivery)=0 then
    raise exception 'Recheck Sales handoff scoping before exposing the inbox';
  end if;
  if position(restriction in delivery)=0 then
    execute replace(delivery,anchor,restriction||anchor);
  end if;
  if position('''/rpc/sphere_reconcile''' in guard)=0 then
    raise exception 'Missing Sphere gateway';
  end if;
  if position('''/rpc/sales_delivery''' in guard)=0 then
    execute replace(guard,'''/rpc/sphere_reconcile''','''/rpc/sphere_reconcile'',''/rpc/sales_delivery''');
  end if;
end
$migration$;

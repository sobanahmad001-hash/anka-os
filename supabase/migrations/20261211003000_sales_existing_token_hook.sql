CREATE OR REPLACE FUNCTION public.hybrid_oauth_token_hook(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare claims jsonb:=event->'claims';
begin
 if claims->'app_metadata'->>'workspace_scope' = 'sales' then
  if coalesce(event->>'client_id',claims->>'client_id') is not null then
   raise exception 'Sales-only accounts cannot authorize OAuth clients';
  end if;
  return public.anka_workspace_token_hook(event);
 end if;
 if coalesce(event->>'client_id',claims->>'client_id') is not null then
  claims:=jsonb_set(claims,'{role}','"hybrid_mcp"'::jsonb);
  claims:=jsonb_set(claims,'{aud}',to_jsonb((select audience from private.hybrid_oauth_resource where singleton)));
 end if;
 return jsonb_build_object('claims',claims);
end;$function$
;

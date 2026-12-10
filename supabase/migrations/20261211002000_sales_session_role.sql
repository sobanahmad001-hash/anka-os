-- Sales sessions use a separate PostgREST role. Never grant authenticated to this role.
create role anka_sales_only nologin noinherit;
grant anka_sales_only to authenticator;
grant usage on schema public, auth to anka_sales_only;
grant execute on function auth.uid() to anka_sales_only;

-- Supabase Auth invokes this hook before signing a token. Read the scope only
-- from administrator-controlled app metadata, including on token refresh.
create function public.anka_workspace_token_hook(event jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare claims jsonb := event->'claims';
begin
  if claims->'app_metadata'->>'workspace_scope' = 'sales' then
    return jsonb_set(event, '{claims,role}', to_jsonb('anka_sales_only'::text));
  end if;
  return event;
end $$;
revoke all on function public.anka_workspace_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.anka_workspace_token_hook(jsonb) to supabase_auth_admin;

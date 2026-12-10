begin;
do $$
declare
  sales jsonb := '{"claims":{"role":"authenticated","app_metadata":{"workspace_scope":"sales"}}}';
  team jsonb := '{"claims":{"role":"authenticated","app_metadata":{}}}';
  spoof jsonb := '{"claims":{"role":"authenticated","user_metadata":{"workspace_scope":"sales"}}}';
begin
  if public.anka_workspace_token_hook(sales)#>>'{claims,role}' is distinct from 'anka_sales_only'
    or public.anka_workspace_token_hook(team) is distinct from team
    or public.anka_workspace_token_hook(spoof) is distinct from spoof then
    raise exception 'Workspace token routing failed';
  end if;
  if pg_has_role('anka_sales_only','authenticated','MEMBER')
    or has_table_privilege('anka_sales_only','public.projects','SELECT')
    or has_table_privilege('anka_sales_only','public.messages','SELECT')
    or has_table_privilege('anka_sales_only','public.campaigns','SELECT') then
    raise exception 'Sales role inherits non-Sales privileges';
  end if;
end $$;
rollback;

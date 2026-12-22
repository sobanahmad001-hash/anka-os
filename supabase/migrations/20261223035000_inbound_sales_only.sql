grant execute on function public.sales_inbound(uuid,jsonb) to anka_sales_only;
do $$ begin
if not has_function_privilege('anka_sales_only','public.sales_inbound(uuid,jsonb)','execute') or has_function_privilege('anon','public.sales_inbound(uuid,jsonb)','execute') or has_function_privilege('anka_design_only','public.sales_inbound(uuid,jsonb)','execute') or has_table_privilege('anka_sales_only','sales_private.inbound_cases','select') then raise exception 'Unexpected inbound access';end if;
end $$;

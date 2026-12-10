-- PostgREST runs this guard before each request, including scoped Sales requests.
grant execute on function public.hybrid_oauth_api_guard() to anka_sales_only;

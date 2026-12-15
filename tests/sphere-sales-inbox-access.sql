-- Use a disposable database with both Sphere and Sales migrations installed.
begin;
set local role anka_design_only;
do $test$
declare
 person uuid := gen_random_uuid();
 claims jsonb := jsonb_build_object('role','anka_design_only','sub',person);
 operation text;
begin
 perform set_config('request.jwt.claims',claims::text,true);
 perform set_config('request.path','/rpc/sales_delivery',true);
 perform public.hybrid_oauth_api_guard();
 if public.sales_delivery('inbox') is distinct from '[]'::jsonb then raise exception 'Unassigned inbox visible'; end if;
 begin
   perform public.sales_delivery('accept',gen_random_uuid());
   raise exception 'Accepted unrelated handoff';
 exception when no_data_found then null;
 end;
 foreach operation in array array['details','send','handoff',null] loop
   begin
     perform public.sales_delivery(operation,gen_random_uuid());
     raise exception 'Other Sales operations allowed';
   exception when insufficient_privilege then null;
   end;
 end loop;
 perform set_config('request.jwt.claims',(claims||'{"client_id":"test"}'::jsonb)::text,true);
 begin
   perform public.hybrid_oauth_api_guard();
   raise exception 'OAuth allowed';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claims',claims::text,true);
 perform set_config('request.path','/rpc/sales_other',true);
 begin
   perform public.hybrid_oauth_api_guard();
   raise exception 'Other RPC allowed';
 exception when insufficient_privilege then null;
 end;
end
$test$;
rollback;

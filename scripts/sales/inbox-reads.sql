-- Only in the rolled-back business access fixture, after inbound revocation.
\ir ../../supabase/migrations/20261223120622_sales_inbox_reads.sql
grant usage on schema auth to authenticated,anka_sales_only;
-- Match the security mode of the existing production lookup for scoped users.
alter function public.sales_invited_role(uuid) security definer;
update sales_private.invitations set access_level='rep' where user_id='00000000-0000-0000-0000-000000000004';
set local role anka_sales_only;
set local test.actor='00000000-0000-0000-0000-000000000004';
do $test$
declare o uuid='00000000-0000-0000-0000-000000000001'; e uuid=gen_random_uuid();
begin
 insert into public.sales_inbox_reads values(o,auth.uid(),e);
 insert into public.sales_inbox_reads values(o,auth.uid(),e) on conflict do nothing;
 assert (select count(*)=1 from public.sales_inbox_reads);
 begin
  insert into public.sales_inbox_reads values(o,'00000000-0000-0000-0000-000000000002',e);
  raise exception 'Cross-member receipt';
 exception when insufficient_privilege then null;end;
end $test$;
reset role;
set local role authenticated;
set local test.actor='00000000-0000-0000-0000-000000000002';
do $test$
begin
 assert not exists(select from public.sales_inbox_reads);
 insert into public.sales_inbox_reads values('00000000-0000-0000-0000-000000000001',auth.uid(),gen_random_uuid());
 assert (select count(*)=1 from public.sales_inbox_reads);
end $test$;
reset role;

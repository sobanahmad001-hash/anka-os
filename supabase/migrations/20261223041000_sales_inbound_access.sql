-- Keep the inbound desk private. Invited users can only call the checked entry point.
alter function public.sales_inbound(uuid,jsonb) set schema sales_private;
revoke all on function sales_private.sales_inbound(uuid,jsonb) from public,anon,authenticated,anka_sales_only,anka_design_only;
create function public.sales_inbound(org_id uuid,cmd jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor uuid=auth.uid(); lvl text=public.sales_role(org_id); op text=coalesce(cmd->>'op','list');
 current_case sales_private.inbound_cases; desired text=cmd->>'stage';
begin
 if actor is null or auth.jwt()->>'client_id' is not null or coalesce(auth.role(),'') not in ('authenticated','anka_sales_only')
  or coalesce(lvl,'') not in ('admin','manager','rep') or sales_private.business_role(org_id,actor) is distinct from lvl
  or (auth.role()='anka_sales_only' and public.sales_invited_role(org_id) is distinct from lvl)
 then raise insufficient_privilege;end if;
 if lvl='rep' and (op not in ('list','update') or cmd?'amount' or desired in ('Proposal','Negotiation','Won','Lost','Spam'))
 then raise insufficient_privilege;end if;
 if op in ('update','assign') then
  select * into current_case from sales_private.inbound_cases c where c.org=org_id and c.request=(cmd->>'id')::uuid
    and (lvl<>'rep' or c.agent=actor) for update;
  if not found then raise insufficient_privilege;end if;
  if desired in ('Won','Proposal','Negotiation') and current_case.qualified_at is null
   then raise exception 'Qualify the inquiry before recording a proposal or decision.';end if;
  -- The legacy stage lookup orders by pipeline name. Never guess between businesses.
  if (current_case.deal is not null or current_case.qualified_at is not null or desired in ('Discovery','Qualified'))
     and (select count(*) from public.sales_pipelines where organization_id=org_id)<>1
   then raise exception 'Review the opportunity in its business pipeline before continuing.';end if;
 end if;
 return sales_private.sales_inbound(org_id,cmd);
end $$;
revoke all on function public.sales_inbound(uuid,jsonb) from public,anon,anka_design_only;
grant execute on function public.sales_inbound(uuid,jsonb) to authenticated,anka_sales_only;

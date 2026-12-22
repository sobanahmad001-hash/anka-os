-- Run after the five migrations on a staging copy with the migration role.
-- Only counts are returned. Compare to baseline and investigate every exception.
select
 (select count(*) from public.sales_records where kind='contact' and not archived) as active_contacts,
 (select count(*) from public.sales_records where kind='contact' and not archived and owner_id is null) as unassigned,
 (select count(*) from public.sales_tasks where completed_at is null) as open_tasks,
 (select count(*) from public.sales_tasks t where t.completed_at is null and t.due_at<=now()
    and exists(select from public.sales_activities a where a.record_id=t.record_id and a.occurred_at>t.due_at)) as review_history,
 (select count(*) from sales_private.customer_relationships where due is not null) as open_business_promises,
 (select count(*) from sales_private.business_grants g where cardinality(rights)>0) as elevated_grants,
 (select count(*) from sales_private.business_grants g where cardinality(rights)>0
    and sales_private.business_rights(g.org,g.pipeline,g.member) is distinct from g.rights) as suspended_grants,
 (select count(*) from sales_private.service_catalog c where
    not exists(select from public.organization_memberships m where m.organization_id=c.org and m.user_id=c.receiver
       and m.status='active' and m.member_kind='team')
    or exists(select from unnest(array['open','won','lost']) outcome_name where not exists(
        select from public.sales_stages s where s.pipeline_id=c.pipeline and s.outcome=outcome_name and not s.retired))
 ) as incomplete_routes,
 (select count(*) from sales_private.delivery_intake i join public.sales_records r on r.id=i.deal
    join public.sales_stages s on r.stage_id=s.id join sales_private.service_catalog c on c.pipeline=s.pipeline_id
    where i.accepted_at is null and c.receiver is distinct from i.receiver) as pending_prior_routes,
 (select count(*) from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
    where n.nspname='sales_private' and t.relname in ('business_grants','business_history','customer_relationships',
       'customer_events','service_catalog','proposal_versions') and t.relrowsecurity and not exists(
       select from unnest(array['anon','authenticated','anka_sales_only','anka_design_only']) role_name
       where has_table_privilege(role_name,t.oid,'SELECT,INSERT,UPDATE,DELETE'))) as protected_tables_of_six;

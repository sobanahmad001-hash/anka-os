-- Explicit project shares never confer business rights, assignment or edit access.
-- Bind each share to its original manager and check both delegations at read time.
create table sales_private.project_viewers(
 company uuid not null, business uuid not null, project uuid not null,
 manager uuid not null, viewer uuid not null check(viewer<>manager),
 granted_at timestamptz not null default now(),
 primary key(company,viewer,project),
 foreign key(company,business,project) references sales_private.project_directory(company,business,id) on delete cascade
);
alter table sales_private.project_viewers enable row level security;
revoke all on sales_private.project_viewers from public,anon,authenticated,anka_sales_only,service_role;

create or replace function public.sales_project_directory(company_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid=auth.uid(); lvl text=sales_private.business_role(company_id,actor);
 own boolean=sales_private.business_admin(company_id);
 team jsonb='{"pipelines":[]}';
begin
 if actor is null or auth.jwt()->>'client_id' is not null or
  coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
  or not (own or coalesce(lvl in ('rep','manager'),false)) then raise insufficient_privilege; end if;
 if own or lvl='manager' then team=public.sales_business_team(company_id); end if;
 return jsonb_build_object('owner',own,'manager',lvl='manager','businesses',team->'pipelines',
  'clients',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'business',c.business,'name',c.name) order by c.name)
   from sales_private.project_clients c where c.company=company_id and exists
    (select from jsonb_array_elements(team->'pipelines') b where b->>'id'=c.business::text)),'[]'),
  'projects',coalesce((select jsonb_agg(
    (case when lvl='manager' and not own and p.manager<>actor then
      jsonb_build_object('id',p.id,'business',p.business,'client',p.client,'name',p.name,'status',p.status,
        'guide',p.guide,'readOnly',true,'agents','[]'::jsonb,'agentCount',cardinality(p.agents))
     when lvl='rep' then to_jsonb(p)-'agents'-'manager'-'company'-'client' else to_jsonb(p)||jsonb_build_object('strategies',coalesce((
      select jsonb_agg(s.campaign) from sales_private.project_strategies s where s.project=p.id
     ),'[]')) end)
     || jsonb_build_object('businessName',b.name,'clientName',c.name,'campaigns',coalesce((
      select jsonb_agg(k.label order by k.label) from sales_private.project_campaigns k where k.project=p.id
     ),'[]')) order by b.name,p.name)
   from sales_private.project_directory p join public.sales_pipelines b on b.id=p.business and b.organization_id=p.company
   left join sales_private.project_clients c on c.id=p.client
   where p.company=company_id and (own or
    (lvl='manager' and 'manage'=any(sales_private.business_rights(company_id,p.business,actor)) and
     (p.manager=actor or (p.status='ready' and
       'manage'=any(sales_private.business_rights(company_id,p.business,p.manager)) and exists(
        select from sales_private.project_viewers v where v.company=p.company and v.business=p.business
        and v.project=p.id and v.manager=p.manager and v.viewer=actor)))) or
    (lvl='rep' and actor=any(p.agents) and p.status='ready' and
     'manage'=any(sales_private.business_rights(company_id,p.business,p.manager))))),'[]'));
end $$;

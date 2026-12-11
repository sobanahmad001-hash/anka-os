-- The gateway authenticates the caller. Recheck their active Sales assignment under lock.
alter table public.sales_research_runs add column contact_id uuid references public.sales_records(id);
create index sales_contact_audits on public.sales_research_runs(contact_id,created_at desc) where contact_id is not null;

create function public.sales_reserve_contact_audit(
  request_id uuid, target uuid, actor uuid, fingerprint text, ceiling bigint, firm text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  person public.sales_records;
  config public.sales_research_provider;
  prior public.sales_research_runs;
  company uuid;
  spent bigint;
begin
  select * into strict person from public.sales_records where id=target and kind='contact' and not archived for update;
  if not exists(select 1 from sales_private.invitations i
    where i.organization_id=person.organization_id and i.user_id=actor
    and (i.access_level='manager' or (i.access_level='rep' and person.owner_id=actor))) then
    raise exception 'Assigned contact required';
  end if;
  select * into strict config from public.sales_research_provider where organization_id=person.organization_id for update;
  select * into prior from public.sales_research_runs where id=request_id;
  if found then
    if (prior.contact_id,prior.actor_id,prior.prompt_hash) is distinct from (target,actor,fingerprint) then
      raise exception 'Request identifier already used';
    end if;
    return jsonb_build_object('replay',true,'status',prior.status,'result',prior.result,'actual',prior.actual);
  end if;
  select coalesce(sum(coalesce(actual,reserved)),0) into spent from public.sales_research_runs
    where organization_id=person.organization_id and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
  if ceiling is null or ceiling<=0 or ceiling>config.request_limit_microusd or spent+ceiling>config.daily_limit_microusd then
    raise exception 'Sales research budget unavailable';
  end if;
  select r.id into company from public.sales_relations l join public.sales_records r on r.id=l.related_id
    where l.record_id=target and l.relation='company' and r.kind='company' and not r.archived
      and r.organization_id=person.organization_id and r.owner_id=person.owner_id
    order by r.created_at,r.id limit 1;
  if company is null then
    insert into public.sales_records(organization_id,kind,name,owner_id,created_by,details)
      values(person.organization_id,'company',left(coalesce(nullif(trim(person.details->>'company_name'),''),nullif(trim(firm),''),person.name),300),
        person.owner_id,actor,jsonb_build_object('industry',person.details->>'industry')) returning id into company;
    insert into public.sales_relations(record_id,related_id,relation) values(target,company,'company');
  end if;
  insert into public.sales_research_runs(id,company_id,contact_id,organization_id,actor_id,mode,prompt_hash,reserved)
    values(request_id,company,target,person.organization_id,actor,'research',fingerprint,ceiling);
  return jsonb_build_object('replay',false);
end $$;
revoke all on function public.sales_reserve_contact_audit(uuid,uuid,uuid,text,bigint,text) from public,anon,authenticated,anka_sales_only;
grant execute on function public.sales_reserve_contact_audit(uuid,uuid,uuid,text,bigint,text) to service_role;
notify pgrst, 'reload schema';

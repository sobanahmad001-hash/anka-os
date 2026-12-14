begin;
create table private.page_seo_versions (
  id uuid primary key,
  organization_id uuid not null,
  project_id uuid not null,
  page_id uuid not null,
  page_url text not null,
  version integer not null check (version > 0),
  fields jsonb not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (project_id, organization_id) references public.projects(id, organization_id),
  unique (project_id, page_id, version)
);
alter table private.page_seo_versions enable row level security;
revoke all on private.page_seo_versions from public, anon, authenticated, service_role;

create function public.website_page_seo_changes(p_org uuid, p_project uuid, p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare page jsonb; draft jsonb; targets jsonb;
begin
  perform private.website_read_authorized(p_org,p_project);
  if not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege; end if;
  select x into strict page from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text;
  select jsonb_build_object('id',id,'version',version,'url',page_url,'fields',fields,'savedAt',created_at)
  into draft from private.page_seo_versions where project_id=p_project and page_id=p_page order by version desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'engagement',t.engagement_id,'url',t.base_url)), '[]') into targets
  from private.website_publication_targets t
  join public.integration_connections c on c.id=t.connection_id and c.updated_at=t.connection_revision
  where t.organization_id=p_org and t.project_id=p_project
    and (page->>'url'=t.base_url or starts_with(page->>'url',t.base_url||'/'))
    and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=auth.uid()
       and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'))
    and not exists(select from private.website_publication_targets n where n.project_id=t.project_id
       and n.organization_id=t.organization_id and n.connection_id=t.connection_id and n.version_number>t.version_number);
  return jsonb_build_object('page',p_page,'url',page->>'url','sourcePage',page->>'sourceId','draft',draft,'targets',targets,
    'canEdit',coalesce(private.n6_project_configuration_authorized(p_org,p_project,auth.uid()),false));
end; $$;

create function public.save_website_page_seo_change(p_org uuid, p_project uuid, p_page uuid, p_url text,
  p_id uuid, p_previous uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; page jsonb; current_row private.page_seo_versions; field text; v text;
begin
  actor:=private.website_write_authorized(p_org,p_project);
  if not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege; end if;
  select x into strict page from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text;
  if p_id is null or p_url is null or p_url is distinct from page->>'url'
    or jsonb_typeof(p_fields) is distinct from 'object' or octet_length(p_fields::text)>16000
    or not p_fields ?& array['title','description','canonical','indexing','schema','breadcrumbs']
    or p_fields - array['title','description','canonical','indexing','schema','breadcrumbs'] <> '{}'::jsonb
  then raise exception 'Invalid SEO fields or changed page'; end if;
  foreach field in array array['title','description','canonical','indexing'] loop
    v:=p_fields->>field;
    if v is not null and (jsonb_typeof(p_fields->field)<>'string' or btrim(v)='' or v<>btrim(v) or v ~ '[[:cntrl:]<>]'
      or length(v)>case field when 'title' then 240 when 'description' then 600 when 'canonical' then 2048 else 7 end)
    then raise exception 'Invalid SEO field'; end if;
  end loop;
  if (p_fields->>'indexing' is not null and p_fields->>'indexing' not in ('index','noindex'))
    or (p_fields->'schema'<>'null' and coalesce(p_fields->>'schema','') not in ('WebPage','AboutPage','ContactPage'))
    or (p_fields->'breadcrumbs'<>'null' and (p_fields->>'breadcrumbs'<>'hierarchy' or page->>'path'='/'))
    or (p_fields->>'canonical' is not null and p_fields->>'canonical' !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?$')
  then raise exception 'Invalid canonical or indexing value'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||':'||p_page::text,0));
  select * into current_row from private.page_seo_versions where project_id=p_project and page_id=p_page order by version desc limit 1;
  if current_row.id=p_id and current_row.created_by=actor and current_row.fields=p_fields and current_row.page_url=p_url then
    return public.website_page_seo_changes(p_org,p_project,p_page);
  end if;
  if current_row.id is distinct from p_previous then raise exception 'SEO draft changed. Reopen the page before saving.' using errcode='40001'; end if;
  insert into private.page_seo_versions(id,organization_id,project_id,page_id,page_url,version,fields,created_by)
    values (p_id,p_org,p_project,p_page,p_url,coalesce(current_row.version,0)+1,p_fields,actor);
  return public.website_page_seo_changes(p_org,p_project,p_page);
end; $$;
revoke all on function public.website_page_seo_changes(uuid,uuid,uuid),
  public.save_website_page_seo_change(uuid,uuid,uuid,text,uuid,uuid,jsonb) from public,anon,service_role;
grant execute on function public.website_page_seo_changes(uuid,uuid,uuid),
  public.save_website_page_seo_change(uuid,uuid,uuid,text,uuid,uuid,jsonb) to authenticated;
commit;

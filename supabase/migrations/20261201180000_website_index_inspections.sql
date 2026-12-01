begin;
create table private.website_index_inspections(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null, project_id uuid not null, page_id uuid not null,
 binding_id uuid not null references private.gsc_property_bindings,
 binding_revision integer not null, page_revision integer not null,
 url text not null, site text not null, observed_at timestamptz not null default now(),
 result jsonb not null check(jsonb_typeof(result)='object'),
 foreign key(project_id,organization_id) references public.projects(id,organization_id)
);
alter table private.website_index_inspections enable row level security;
revoke all on private.website_index_inspections from public,anon,authenticated,service_role;
create index website_index_inspections_page on private.website_index_inspections(project_id,page_id,observed_at desc);

create function public.website_index_inspection_scope(p_org uuid,p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b private.gsc_property_bindings; item jsonb; ctx jsonb;
begin
 perform private.website_read_authorized(p_org,p_project);
 if (public.work_drive_settings(p_org,p_project)->>'manage')::boolean is not true then raise insufficient_privilege; end if;
 select x into item from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 if item is null or coalesce(item->>'url','')='' then raise exception 'Exact page URL required'; end if;
 select * into strict b from private.gsc_property_bindings where organization_id=p_org and project_id=p_project;
 ctx:=private.gsc_active_scope(p_org,p_project,b.id);
 return ctx||jsonb_build_object('binding',b.id,'page',p_page,'url',item->>'url','pageRevision',item->'revision');
end;$$;

create function public.website_index_inspection(p_org uuid,p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item jsonb; b private.gsc_property_bindings; receipt private.website_index_inspections;
begin
 perform private.website_read_authorized(p_org,p_project);
 if not coalesce(private.can_access_project(p_project),false) then raise insufficient_privilege;end if;
 select x into item from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 if item is null then raise no_data_found;end if;
 select * into b from private.gsc_property_bindings where organization_id=p_org and project_id=p_project;
 select * into receipt from private.website_index_inspections where organization_id=p_org and project_id=p_project and page_id=p_page order by observed_at desc,id desc limit 1;
 if not found then return null;end if;
 return jsonb_build_object('url',receipt.url,'site',receipt.site,'observedAt',receipt.observed_at,'result',receipt.result,
 'recheck',receipt.url is distinct from item->>'url' or receipt.page_revision is distinct from (item->>'revision')::integer or receipt.binding_id is distinct from b.id or receipt.binding_revision is distinct from b.revision);
end;$$;

create function public.commit_website_index_inspection(p_org uuid,p_project uuid,p_page uuid,p_scope jsonb,p_result jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare b private.gsc_property_bindings; item jsonb; ctx jsonb;
begin
 select * into strict b from private.gsc_property_bindings where organization_id=p_org and project_id=p_project and id=(p_scope->>'binding')::uuid for share;
 ctx:=private.gsc_active_scope(p_org,p_project,b.id);
 select x into item from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 if item is null or p_scope->>'page' is distinct from p_page::text or p_scope->>'url' is distinct from item->>'url'
 or p_scope->>'pageRevision' is distinct from item->>'revision' or p_scope->>'revision' is distinct from ctx->>'revision'
 or p_scope->>'site' is distinct from ctx->>'site' or p_scope->>'connection' is distinct from ctx->>'connection'
 then raise exception 'Page or binding changed';end if;
 if jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text)>12000
 or p_result->>'state' not in ('ready','failed') then raise exception 'Invalid inspection result';end if;
 insert into private.website_index_inspections(organization_id,project_id,page_id,binding_id,binding_revision,page_revision,url,site,result)
 values(p_org,p_project,p_page,b.id,b.revision,(item->>'revision')::integer,item->>'url',b.site,p_result);
end;$$;
revoke all on function public.website_index_inspection_scope(uuid,uuid,uuid),public.website_index_inspection(uuid,uuid,uuid),public.commit_website_index_inspection(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.website_index_inspection_scope(uuid,uuid,uuid),public.website_index_inspection(uuid,uuid,uuid) to authenticated;
grant execute on function public.commit_website_index_inspection(uuid,uuid,uuid,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;

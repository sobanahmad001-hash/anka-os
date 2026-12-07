begin;
create table private.website_product_trees (
 project_id uuid primary key, organization_id uuid not null,
 revision int not null default 0, groups jsonb not null default '[]',
 placements jsonb not null default '{}',
 foreign key(project_id,organization_id) references public.projects(id,organization_id) on delete cascade
);
alter table private.website_product_trees enable row level security;
revoke all on private.website_product_trees from public, anon, authenticated;
create function public.read_website_product_tree(p_org uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.website_read_authorized(p_org,p_project);
 if not coalesce(private.can_access_project(p_project),false) then raise exception 'Project unavailable' using errcode='42501'; end if;
 return coalesce((select jsonb_build_object('revision',revision,'groups',groups,'placements',placements)
 from private.website_product_trees where project_id=p_project and organization_id=p_org),
 '{"revision":0,"groups":[],"placements":{}}'::jsonb);
end; $$;
create function public.change_website_product_tree(p_org uuid,p_project uuid,p_revision int,p_change jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare tree private.website_product_trees; parent_key text:=p_change->>'parent'; item text:=p_change->>'page';
 group_label text:=btrim(p_change->>'label'); ancestor text; steps int:=0;
begin
 perform private.website_write_authorized(p_org,p_project);
 if not coalesce(private.can_access_project(p_project),false) then raise exception 'Project unavailable' using errcode='42501'; end if;
 insert into private.website_product_trees(project_id,organization_id) values(p_project,p_org) on conflict do nothing;
 select * into strict tree from private.website_product_trees where project_id=p_project and organization_id=p_org for update;
 if p_revision is distinct from tree.revision then raise exception 'Structure changed. Reload before editing.'; end if;
 if parent_key is null or (parent_key<>'' and not exists(select from jsonb_array_elements(tree.groups) g where g->>'key'=parent_key)
 and not exists(select from private.website_inventory_rows(p_org,p_project) p where p->>'id'=parent_key)) then raise exception 'Choose an existing parent'; end if;
 case p_change->>'action'
 when 'add_group' then
  if group_label is null or length(group_label) not between 1 and 100 or jsonb_array_length(tree.groups)>=1000
   or exists(select from jsonb_array_elements(tree.groups) g where lower(g->>'label')=lower(group_label) and g->>'parent'=parent_key)
   then raise exception 'Choose a unique group name under this parent'; end if;
  tree.groups:=tree.groups||jsonb_build_array(jsonb_build_object('key','group-'||gen_random_uuid()::text,'label',group_label,'parent',parent_key));
 when 'place_page' then
  if not exists(select from private.website_inventory_rows(p_org,p_project) p where p->>'id'=item) then raise exception 'Choose an existing project page'; end if;
  ancestor:=parent_key;
  while coalesce(ancestor,'')<>'' loop
   steps:=steps+1;
   if ancestor=item or steps>100 then raise exception 'Choose a parent outside this branch'; end if;
   ancestor:=coalesce(tree.placements->>ancestor,(select g->>'parent' from jsonb_array_elements(tree.groups) g where g->>'key'=ancestor));
  end loop;
  tree.placements:=jsonb_set(tree.placements,array[item],to_jsonb(parent_key));
 else raise exception 'Unknown structure action'; end case;
 update private.website_product_trees set revision=revision+1,groups=tree.groups,placements=tree.placements where project_id=p_project;
 return public.read_website_product_tree(p_org,p_project);
end; $$;
revoke all on function public.read_website_product_tree(uuid,uuid), public.change_website_product_tree(uuid,uuid,int,jsonb) from public,anon;
grant execute on function public.read_website_product_tree(uuid,uuid), public.change_website_product_tree(uuid,uuid,int,jsonb) to authenticated;
commit;

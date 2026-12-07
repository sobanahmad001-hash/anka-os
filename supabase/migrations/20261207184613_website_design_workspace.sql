begin;
set local lock_timeout='5s';
create unique index project_shared_chat_design_parent on private.project_shared_chat_messages(project_id,(evidence->'design'->'version'->>'parent_id')) where evidence->'design'->'version'->>'parent_id' is not null;
-- Immutable manual versions reuse the canonical page chat record and approval path.
create function private.website_design_json(p_value jsonb) returns text
language plpgsql immutable set search_path='' as $$
declare result text;
begin
 case jsonb_typeof(p_value)
 when 'object' then select '{'||coalesce(string_agg(to_jsonb(key)::text||':'||private.website_design_json(value),',' order by key collate "C"),'')||'}' into result from jsonb_each(p_value);
 when 'array' then select '['||coalesce(string_agg(private.website_design_json(value),',' order by ordinal),'')||']' into result from jsonb_array_elements(p_value) with ordinality a(value,ordinal);
 else result:=p_value::text;
 end case;
 return result;
end;$$;
revoke all on function private.website_design_json(jsonb) from public,anon,authenticated,service_role;

create function public.save_website_design_section(p_org uuid,p_project uuid,p_page uuid,p_base uuid,p_request uuid,p_section text,p_patch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; proposal jsonb; design jsonb; base private.project_shared_chat_messages; result private.project_shared_chat_messages;
 section_index integer; layout_index integer; field text; value jsonb; viewport text; dimension text; numeric_value numeric; protected jsonb;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_base);
 perform private.website_write_authorized(p_org,p_project);
 if p_request is null or jsonb_typeof(p_patch) is distinct from 'object' or p_patch='{}'::jsonb or length(p_patch::text)>16000 then raise exception 'Bounded section edit required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_page::text,812));
 select * into result from private.project_shared_chat_messages where id=p_request;
 if found then
  if result.organization_id<>p_org or result.project_id<>p_project or result.author_id<>auth.uid() or result.evidence->'edit' is distinct from jsonb_build_object('base',p_base,'section',p_section,'patch',p_patch) then raise exception 'Original edit request differs'; end if;
  return to_jsonb(result);
 end if;
 if exists(select from private.project_shared_chat_messages where project_id=p_project and evidence->'design'->'version'->>'parent_id'=p_base::text) then raise exception 'A newer version exists; reopen before editing' using errcode='40001'; end if;
 select * into strict base from private.project_shared_chat_messages where id=p_base;
 design:=source->'design'; proposal:=design->'proposal';
 select ordinality::integer-1 into section_index from jsonb_array_elements(proposal->'content'->'sections') with ordinality a where a.value->>'key'=p_section;
 select ordinality::integer-1 into layout_index from jsonb_array_elements(proposal->'layout'->'sections') with ordinality a where a.value->>'source_key'=p_section;
 if section_index is null or layout_index is null then raise exception 'Select an existing section'; end if;
 for field,value in select * from jsonb_each(p_patch) loop
  if field in ('heading','eyebrow') then
   if jsonb_typeof(value)<>'string' or length(value#>>'{}')>(case when field='heading' then 240 else 80 end) or (field='heading' and btrim(value#>>'{}')='') or (value#>>'{}')~'[<>[:cntrl:]]' then raise exception 'Bounded section text required'; end if;
   proposal:=jsonb_set(proposal,array['content','sections',section_index::text,field],value);
  elsif field='paragraphs' then
   if jsonb_typeof(value)<>'array' or jsonb_array_length(value)>5 or exists(select from jsonb_array_elements(value) v where jsonb_typeof(v)<>'string' or length(v#>>'{}') not between 1 and 1600 or (v#>>'{}')~'[<>[:cntrl:]]') then raise exception 'At most five plain paragraphs required'; end if;
   proposal:=jsonb_set(proposal,array['content','sections',section_index::text,field],value);
  elsif field in ('surface','component') then
   if field='surface' and (value#>>'{}') not in ('background','surface','ink') or field='component' and (value#>>'{}') not in ('hero','prose','feature_grid','process','faq','call_to_action') then raise exception 'Supported section treatment required'; end if;
   if jsonb_typeof(value)<>'string' then raise exception 'Section treatment required'; end if;
   proposal:=jsonb_set(proposal,array['layout','sections',layout_index::text,field],value);
  elsif field='effects' then
   if jsonb_typeof(value)<>'object' or (select array_agg(key order by key) from jsonb_object_keys(value) key) is distinct from array['hero','hover','reveal','sticky'] or coalesce(value->>'hero','') not in ('split','centered','immersive') or coalesce(value->>'hover','') not in ('none','lift') or jsonb_typeof(value->'sticky')<>'boolean' or jsonb_typeof(value->'reveal')<>'boolean' then raise exception 'Supported section interactions required'; end if;
   proposal:=jsonb_set(proposal,array['layout','sections',layout_index::text,'effects'],value);
  elsif field in ('desktop','mobile') then
   viewport:=field;
   if jsonb_typeof(value)<>'object' or (select array_agg(key order by key) from jsonb_object_keys(value) key) is distinct from array['alignment','body_size','columns','heading_size','padding_bottom','padding_top'] then raise exception 'Exact responsive controls required'; end if;
   if coalesce(value->>'alignment','') not in ('left','center') then raise exception 'Supported alignment required'; end if;
   foreach dimension in array array['body_size','columns','heading_size','padding_bottom','padding_top'] loop
    if jsonb_typeof(value->dimension)<>'number' then raise exception 'Numeric layout control required'; end if;
    numeric_value:=(value->>dimension)::numeric;
    if numeric_value<>trunc(numeric_value) or numeric_value<(case dimension when 'columns' then 1 when 'heading_size' then 24 else 16 end)
     or numeric_value>(case dimension when 'columns' then case when viewport='mobile' then 1 else 4 end when 'heading_size' then case when viewport='mobile' then 56 else 100 end when 'body_size' then 24 else 160 end) then raise exception 'Layout value out of range'; end if;
   end loop;
   proposal:=jsonb_set(proposal,array['layout','sections',layout_index::text,viewport],value);
  else raise exception 'Unsupported section edit'; end if;
 end loop;
 select jsonb_agg(k order by k) into protected from (select distinct a.value#>>'{}' k from jsonb_array_elements(coalesce(design->'version'->'protected_sections','[]'::jsonb)||jsonb_build_array(p_section)) a) s;
 design:=design||jsonb_build_object('proposal',proposal,'payload_checksum',encode(extensions.digest(private.website_design_json(proposal),'sha256'),'hex'),'version',jsonb_build_object('parent_id',p_base,'origin','manual','protected_sections',protected));
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence)
 values(p_request,p_org,p_project,'website',auth.uid(),'Manual page design edit saved for review. Section: '||p_section,'user',
  jsonb_build_object('action','manual_design_edit','input',base.evidence->'input','design',design,'edit',jsonb_build_object('base',p_base,'section',p_section,'patch',p_patch))) returning * into result;
 return to_jsonb(result);
end;$$;
revoke all on function public.save_website_design_section(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_website_design_section(uuid,uuid,uuid,uuid,uuid,text,jsonb) to authenticated;
create or replace function private.website_design_draft_source(p_org uuid,p_project uuid,p_page uuid,p_reply uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.project_shared_chat_messages; design jsonb; page jsonb;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 select * into strict source from private.project_shared_chat_messages where id=p_reply and organization_id=p_org and project_id=p_project and channel='website' and (role='assistant' or (role='user' and evidence->>'action'='manual_design_edit'));
 design:=source.evidence->'design';
 select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 if page is null or design->>'schema' is distinct from 'website_page_design_proposal'
  or design->>'status' is distinct from 'pending_review' or design->>'schema_version' is distinct from '1'
  or jsonb_typeof(design->'proposal') is distinct from 'object'
  or design->'scope'->>'organization_id' is distinct from p_org::text
  or design->'scope'->>'project_id' is distinct from p_project::text
  or design->'scope'->>'page_id' is distinct from p_page::text
  or design->'scope'->'page_revision' is distinct from page->'revision'
  or design->'scope'->>'page_url' is distinct from page->>'url'
  or coalesce(design->>'payload_checksum','') !~ '^[0-9a-f]{64}$'
 then raise exception 'Saved design does not match the current page; reopen the page'; end if;
 if not exists(select from private.website_page_work_links l where l.project_id=p_project and l.page_id=p_page and l.kind='engagement_work_item' and l.work_id::text=design->'scope'->>'work_item_id') then raise insufficient_privilege; end if;
 perform private.work_asset_card(p_org,p_project,'engagement_work_item',(design->'scope'->>'work_item_id')::uuid,false);
 return jsonb_build_object('reply_id',source.id,'created_at',source.created_at,'design',design);
exception when no_data_found then raise insufficient_privilege;
end;$$;
create or replace function public.read_website_page_design(p_org uuid,p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 if not exists(select from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text) then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(to_jsonb(r)) from (
 select id,body,created_at,evidence from private.project_shared_chat_messages
 where organization_id=p_org and project_id=p_project and channel='website' and (role='assistant' or (role='user' and evidence->>'action'='manual_design_edit'))
 and evidence->'input'->>'kind'='page_design' and evidence->'input'->>'page_id'=p_page::text
 order by created_at desc,id desc limit 50)r),'[]'::jsonb);
end;$$;
alter function private.website_page_design_binding(uuid,uuid,jsonb) rename to website_page_design_binding_initial;
create function private.website_page_design_binding(p_org uuid,p_project uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare binding jsonb; source jsonb; base_input jsonb; guidance jsonb;
begin
 base_input:=p_input-'base_version_id';
 binding:=private.website_page_design_binding_initial(p_org,p_project,base_input);
 binding:=binding||jsonb_build_object('page_copy',(select x->'brief' from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_input->>'page_id'));
 binding:=binding||jsonb_build_object('gsc',public.gsc_page_performance(p_org,p_project,(p_input->>'page_id')::uuid,0));
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into guidance from (
  select distinct on (v.document_id) v.id,v.version,v.title,left(v.body,6000) as recorded_guidance,'Recorded source; not a new approval'::text as status
  from private.work_content_versions v join private.work_asset_pins pin on pin.project_id=v.project_id and pin.asset_id=v.id and pin.asset_kind='content'
  join public.brand_deliverable_cards c on c.work_item_id=pin.card_id and pin.card_kind='engagement_work_item' and c.project_id=p_project and c.organization_id=p_org
  where v.project_id=p_project and (v.title ilike '%worksheet%' or v.title ilike '%vision%' or v.title ilike '%positioning%') order by v.document_id,v.version desc limit 8
 ) r;
 binding:=binding||jsonb_build_object('brand_guidance',guidance);
 if p_input ? 'base_version_id' then
  source:=private.website_design_draft_source(p_org,p_project,(p_input->>'page_id')::uuid,(p_input->>'base_version_id')::uuid);
  if source->'design'->'scope' is distinct from binding->'scope' or source->'design'->'sources' is distinct from binding->'sources' then raise exception 'Edit the selected version using its original brand and research sources'; end if;
  binding:=binding||jsonb_build_object('base_design',jsonb_build_object('id',p_input->>'base_version_id','proposal',source->'design'->'proposal','protected_sections',coalesce(source->'design'->'version'->'protected_sections','[]'::jsonb)));
 end if;
 return binding;
end;$$;
revoke all on function private.website_page_design_binding(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function private.website_design_version_parent() returns trigger language plpgsql set search_path='' as $$
declare parent_id text:=new.evidence->'design'->'version'->>'parent_id';
begin
 if parent_id is not null then
  perform pg_advisory_xact_lock(hashtextextended(new.evidence->'design'->'scope'->>'page_id',812));
  if exists(select from private.project_shared_chat_messages m where m.id<>new.id and m.project_id=new.project_id and m.evidence->'design'->'version'->>'parent_id'=parent_id) then
   raise exception 'A newer page design was saved while this edit was running. Reopen that version; the original AI execution is retained.' using errcode='40001';
  end if;
 end if;
 return new;
end;$$;
revoke all on function private.website_design_version_parent() from public,anon,authenticated,service_role;
create trigger website_design_version_parent before insert on private.project_shared_chat_messages for each row execute function private.website_design_version_parent();
notify pgrst,'reload schema';
commit;

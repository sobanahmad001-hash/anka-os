begin;
set local lock_timeout='5s';
alter function private.website_page_design_binding(uuid,uuid,jsonb) rename to website_page_design_binding_workspace;
create function private.website_page_design_binding(p_org uuid,p_project uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare binding jsonb; selected text:=p_input->>'section_key'; source jsonb; source_row private.project_shared_chat_messages; board_body text; paths jsonb;
begin
 if p_input ? 'base_version_id' then
  source:=private.website_design_draft_source(p_org,p_project,(p_input->>'page_id')::uuid,(p_input->>'base_version_id')::uuid);
  select * into source_row from private.project_shared_chat_messages where id=(p_input->>'base_version_id')::uuid;
 end if;
 if source is not null and exists(select from private.website_child_page_batches b cross join lateral jsonb_array_elements(b.result->'children')c where b.project_id=p_project and b.organization_id=p_org and c->>'id'=p_input->>'page_id') then
  if (p_input-'section_key'-'edit_mode'-'base_version_id') is distinct from ((source_row.evidence->'input')-'section_key'-'edit_mode'-'base_version_id') or p_input->>'edit_mode' is distinct from 'visual' then raise exception 'Use the saved child version for a section visual refinement'; end if;
  select body into strict board_body from private.work_content_versions where id=(source->'design'->'sources'->'moodboard'->>'version_id')::uuid and project_id=p_project;
  select coalesce(jsonb_agg(x->>'url'),'[]') into paths from private.website_inventory_rows(p_org,p_project)x where x->>'url' like 'https://%';
  binding:=jsonb_build_object('scope',source->'design'->'scope','sources',source->'design'->'sources','allowed_paths',paths,'moodboard_body',board_body,'page_copy','Inherited layout draft. Child copy and research remain unverified.','gsc',public.gsc_page_performance(p_org,p_project,(p_input->>'page_id')::uuid,0),'base_design',jsonb_build_object('id',p_input->>'base_version_id','proposal',source->'design'->'proposal','protected_sections',coalesce(source->'design'->'version'->'protected_sections','[]')));
 else
  binding:=private.website_page_design_binding_workspace(p_org,p_project,p_input-'section_key'-'edit_mode');
 end if;
 if p_input ? 'section_key' or p_input ? 'edit_mode' then
  if p_input->>'edit_mode' is distinct from 'visual' or binding->'base_design' is null
   or not exists(select from jsonb_array_elements(binding->'base_design'->'proposal'->'content'->'sections')s where s->>'key'=selected)
   then raise exception 'Select an existing section and saved version for visual refinement'; end if;
  if exists(select from private.project_shared_chat_messages where project_id=p_project and evidence->'design'->'version'->>'parent_id'=p_input->>'base_version_id') then raise exception 'A newer design exists. Reopen before requesting an edit.' using errcode='40001'; end if;
  binding:=binding||jsonb_build_object('edit',jsonb_build_object('mode','visual','section',selected,'preserve_copy_and_urls',true));
 end if;
 return binding;
end;$$;
revoke all on function private.website_page_design_binding(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create table private.website_child_page_batches(
 request_id uuid primary key, organization_id uuid not null,project_id uuid not null,actor_id uuid not null,
 parent_id uuid not null,template_version uuid not null,proposal jsonb not null,result jsonb,
 created_at timestamptz not null default now(),
 foreign key(project_id,organization_id) references public.projects(id,organization_id)
);
alter table private.website_child_page_batches enable row level security;
revoke all on private.website_child_page_batches from public,anon,authenticated,service_role;
create function public.prepare_website_child_pages(p_org uuid,p_project uuid,p_parent uuid,p_request uuid,p_children jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare parent jsonb; source jsonb; template_id uuid; child jsonb; children jsonb:='[]'; path text; prior private.website_child_page_batches; result jsonb;
begin
 perform private.website_write_authorized(p_org,p_project);
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid()) then raise insufficient_privilege; end if;
 if p_request is null or jsonb_typeof(p_children) is distinct from 'array' or jsonb_array_length(p_children) not between 1 and 5 then raise exception 'Choose one to five child pages'; end if;
 select * into prior from private.website_child_page_batches where request_id=p_request;
 if found then
  if prior.organization_id<>p_org or prior.project_id<>p_project or prior.actor_id<>auth.uid() or prior.parent_id<>p_parent or prior.proposal->'requested_children' is distinct from p_children then raise exception 'Original child-page request differs'; end if;
  return prior.proposal;
 end if;
 select x into parent from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_parent::text;
 if parent is null or coalesce(parent->>'url','') !~ '^https://[^/@?#[:space:]]+/' then raise exception 'Choose a project parent with a saved HTTPS intended URL'; end if;
 select id into template_id from private.project_shared_chat_messages where project_id=p_project and organization_id=p_org and evidence->'input'->>'page_id'=p_parent::text and evidence->'design'->'proposal' is not null order by created_at desc,id desc limit 1;
 if template_id is null then raise exception 'Save a native design on the parent before creating template-based children'; end if;
 source:=private.website_design_draft_source(p_org,p_project,p_parent,template_id);
 for child in select value from jsonb_array_elements(p_children) loop
  if (select array_agg(key order by key) from jsonb_object_keys(child)key) is distinct from array['slug','title'] or coalesce(child->>'slug','') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(child->>'slug')>100 or coalesce(length(btrim(child->>'title')),0) not between 1 and 180 or (child->>'title')~'[<>[:cntrl:]]' then raise exception 'Bounded title and unique URL slug required'; end if;
  path:=rtrim(parent->>'path','/')||'/'||(child->>'slug');
  if exists(select from jsonb_array_elements(children)c where c->>'path'=path) then raise exception 'Duplicate child path'; end if;
  children:=children||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'design_id',gen_random_uuid(),'title',btrim(child->>'title'),'path',path,'url',substring(parent->>'url' from '^https://[^/]+')||path,'conflict',exists(select from private.website_inventory_rows(p_org,p_project)x where lower(rtrim(x->>'path','/'))=lower(path))));
 end loop;
 result:=jsonb_build_object('request_id',p_request,'parent_title',parent->>'title','parent_revision',parent->'revision','template_version',template_id,'requested_children',p_children,'children',children);
 insert into private.website_child_page_batches(request_id,organization_id,project_id,actor_id,parent_id,template_version,proposal) values(p_request,p_org,p_project,auth.uid(),p_parent,template_id,result);
 return result;
end;$$;
create function public.confirm_website_child_pages(p_org uuid,p_project uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare batch private.website_child_page_batches; source jsonb; parent jsonb; design jsonb; proposal jsonb; child jsonb; item jsonb; sections jsonb; base private.project_shared_chat_messages; parent_work public.work_items; new_work public.work_items; tree jsonb; final_receipt jsonb; created jsonb:='[]'; input jsonb;
begin
 perform private.website_write_authorized(p_org,p_project);
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid()) then raise insufficient_privilege; end if;
 select * into strict batch from private.website_child_page_batches where request_id=p_request and organization_id=p_org and project_id=p_project and actor_id=auth.uid() for update;
 if batch.result is not null then return batch.result; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,813));
 select x into parent from private.website_inventory_rows(p_org,p_project)x where x->>'id'=batch.parent_id::text;
 if parent is null or parent->'revision' is distinct from batch.proposal->'parent_revision' then raise exception 'Parent changed; review a new batch'; end if;
 source:=private.website_design_draft_source(p_org,p_project,batch.parent_id,batch.template_version);
 if exists(select from private.project_shared_chat_messages where project_id=p_project and evidence->'design'->'version'->>'parent_id'=batch.template_version::text) then raise exception 'Parent design changed; review a new batch'; end if;
 select * into strict base from private.project_shared_chat_messages where id=batch.template_version;
 select * into strict parent_work from public.work_items where id=(source->'design'->'scope'->>'work_item_id')::uuid and project_id=p_project and organization_id=p_org and deleted_at is null;
 for child in select value from jsonb_array_elements(batch.proposal->'children') loop
  if exists(select from private.website_inventory_rows(p_org,p_project)x where lower(rtrim(x->>'path','/'))=lower(child->>'path')) then raise exception 'A proposed child path already exists. Review a new batch; no pages were created.'; end if;
 end loop;
 tree:=public.read_website_product_tree(p_org,p_project);
 for child in select value from jsonb_array_elements(batch.proposal->'children') loop
  perform public.save_website_manual_page(p_org,p_project,(child->>'id')::uuid,null,0,jsonb_build_object('title',child->>'title','path',child->>'path','url',child->>'url','state','new','brief','Editable child-page scaffold. Layout and brand context inherited from parent design '||batch.template_version::text||'. Page-specific copy, research and keyword targets require review.','mode','undecided','targets','[]'::jsonb));
  new_work:=public.save_work_item(null,parent_work.engagement_id,child->>'title','Child page design draft; inherited layout, copy requires review.','task','medium','not_started',null,parent_work.department_id,null,null,null,null,null,0,null,auth.uid(),'manual');
  perform public.website_page_work_link(p_org,p_project,(child->>'id')::uuid,'engagement_work_item',new_work.id,false);
  tree:=public.change_website_product_tree(p_org,p_project,(tree->>'revision')::int,jsonb_build_object('action','place_page','page',child->>'id','parent',batch.parent_id));
  design:=source->'design'; proposal:=design->'proposal'; sections:='[]';
  for item in select value from jsonb_array_elements(proposal->'content'->'sections') loop
   item:=item||jsonb_build_object('eyebrow','Draft copy — review required','heading',case when jsonb_array_length(sections)=0 then child->>'title' else 'Draft '||(item->>'key') end,'paragraphs',jsonb_build_array('Add page-specific copy for '||(child->>'title')||'. This draft inherits its parent layout, not verified page evidence.'),'items','[]'::jsonb);
   sections:=sections||jsonb_build_array(item);
  end loop;
  proposal:=jsonb_set(proposal,'{content}',(proposal->'content')||jsonb_build_object('title',child->>'title','summary','Editable scaffold; page-specific copy pending review.','sections',sections));
  proposal:=jsonb_set(proposal,'{brief}',(proposal->'brief')||jsonb_build_object('objective','Draft '||(child->>'title'),'evidence_gaps',jsonb_build_array('Child-specific audience, goal, copy, keyword targets and research are not verified. Parent brand context and layout are inherited.')));
  proposal:=jsonb_set(proposal,'{review_notes}',jsonb_build_array('Inherited parent layout and brand sources. New headings and placeholder copy are generated scaffolding, not researched content. Review inherited CTAs and imagery for this child before approval.'));
  design:=design||jsonb_build_object('proposal',proposal,'payload_checksum',encode(extensions.digest(private.website_design_json(proposal),'sha256'),'hex'),'scope',(design->'scope')||jsonb_build_object('page_id',child->>'id','page_url',child->>'url','page_revision',1,'work_item_id',new_work.id),'version',jsonb_build_object('origin','template','template_id',batch.template_version,'template_page_id',batch.parent_id,'protected_sections','[]'::jsonb));
  input:=(base.evidence->'input')-'base_version_id'-'section_key'-'edit_mode';
  input:=input||jsonb_build_object('page_id',child->>'id','expected_revision',1,'work_item_id',new_work.id);
  insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,author_id,body,role,evidence) values((child->>'design_id')::uuid,p_org,p_project,'website',auth.uid(),'Editable child-page scaffold created after owner confirmation. Copy requires review.','user',jsonb_build_object('action','manual_design_edit','input',input,'design',design,'batch_request_id',p_request));
  created:=created||jsonb_build_array(child||jsonb_build_object('work_item_id',new_work.id));
 end loop;
 final_receipt:=jsonb_build_object('request_id',p_request,'children',created,'status','drafts_created','published',false);
 update private.website_child_page_batches b set result=final_receipt where b.request_id=p_request;
 return final_receipt;
exception when no_data_found then raise insufficient_privilege;
end;$$;
revoke all on function public.prepare_website_child_pages(uuid,uuid,uuid,uuid,jsonb),public.confirm_website_child_pages(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.prepare_website_child_pages(uuid,uuid,uuid,uuid,jsonb),public.confirm_website_child_pages(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

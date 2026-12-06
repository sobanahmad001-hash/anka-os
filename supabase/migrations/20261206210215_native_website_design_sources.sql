begin;
set local lock_timeout='5s';

create or replace function private.website_page_design_contract() returns text language sql immutable set search_path='' as $f$
select $contract$
Exact JSON keys: brief,site,tokens,content,layout,media,review_notes.
brief: {objective,audience,intent,conversion_goal,rationale: strings; constraints,evidence_gaps: string arrays}.
site: {title,language,footer: strings; navigation:[{label,path}]}.
tokens: {palette:{background,surface,ink,muted,accent,border: six-digit hex colours},typography:{heading_family,body_family: Inter|Georgia|Arial|Libre Baskerville|DM Sans;heading_weight,body_weight:400|500|600|700},spacing_unit:number 4..12,radius:number 0..24}.
content: {title,summary,sections:[{key:unique lowercase slug,eyebrow:string (empty allowed),heading,paragraphs:string[],items:[{title,body}],action:{label,path}|null,secondary_action:{label,path}|null}]}.
layout: {desktop:{width:1440,max_content_width:1000..1320,gutter:24..120},mobile:{width:390,gutter:16..32},sections:[{source_key,component:hero|prose|feature_grid|process|faq|call_to_action,desktop:{columns:integer 1..4,padding_top:16..160,padding_bottom:16..160,heading_size:24..100,body_size:16..24,alignment:left|center},mobile:{columns:1,padding_top:16..160,padding_bottom:16..160,heading_size:24..56,body_size:16..24,alignment:left|center},surface:background|surface|ink,media_key:string|null}]}.
media:[{key,kind:threshold_vector,description,foreground:hex,background:hex,stroke_width:1..4}]. Native board designs also allow {key,kind:photo_placement,description} for planned photography. Such entries have no image URL or bytes. Use approved board background and ink; the third native swatch is the accent. Figma proposals retain vector-only media and the third swatch as border. review_notes:nonempty string array.
3..7 sections, one layout binding per content section. Navigation and actions must use EXACT allowed_paths or #existing-section-key. Max 8 items/section, 5 paragraphs/section. All keys required; no extras. Return the JSON object only. No provenance/receipt fields: server adds those.
$contract$;
$f$;

create or replace function private.website_page_design_binding(p_org uuid,p_project uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare page jsonb; research private.project_shared_chat_messages; board private.work_content_versions; approval private.project_shared_chat_messages; paths jsonb; owner_id uuid; study jsonb;
 fields text[]; native boolean;
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 select array_agg(k order by k) into fields from jsonb_object_keys(p_input)k;
 native:=fields=array['approval_id','board_version_id','expected_revision','kind','page_id','research_reply_id','work_item_id'];
 if p_input->>'kind' is distinct from 'page_design' or (native is not true and fields is distinct from array['approval_id','board_version_id','expected_revision','figma_file_key','figma_node_id','kind','page_id','research_reply_id','work_item_id']) then raise exception 'Exact design source selection required'; end if;
 select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_input->>'page_id';
 if page is null or page->'revision' is distinct from p_input->'expected_revision' then raise exception 'Page changed; reopen before designing'; end if;
 if not exists(select from private.website_page_work_links l where l.project_id=p_project and l.page_id=(p_input->>'page_id')::uuid and l.kind='engagement_work_item' and l.work_id=(p_input->>'work_item_id')::uuid and exists(select from public.work_items w where w.id=l.work_id and w.project_id=p_project and w.deleted_at is null)) then raise exception 'Select the existing linked page Work card'; end if;
 select * into strict research from private.project_shared_chat_messages where id=(p_input->>'research_reply_id')::uuid and organization_id=p_org and project_id=p_project and channel='website' and role='assistant' and evidence->'input'->>'page_id'=p_input->>'page_id' and evidence->'input'->>'kind'='page_research' and evidence->'research'->>'status'='pending_review';
 select * into strict board from private.work_content_versions where id=(p_input->>'board_version_id')::uuid and project_id=p_project;
 study:=substring(board.body from position(E'\n' in board.body)+1)::jsonb;
 if study->>'version'<>board.version::text or length(coalesce(study->>'title','')) not between 1 and 120 then raise exception 'Versioned mood board source required'; end if;
 select p.owner_id into owner_id from public.projects p where p.id=p_project and p.organization_id=p_org;
 select * into strict approval from private.project_shared_chat_messages where id=(p_input->>'approval_id')::uuid and organization_id=p_org and project_id=p_project and channel='branding' and role='user' and author_id=owner_id and body like 'Owner approval%' and position(board.id::text in body)>0 and (position('approved for editable Figma handoff' in body)>0 or (native and position('approved for native Website design' in body)>0));
 if not native then
 if coalesce(p_input->>'figma_file_key','') !~ '^[A-Za-z0-9]{10,80}$' or coalesce(p_input->>'figma_node_id','') !~ '^[0-9]+:[0-9]+$' then raise exception 'Exact Figma source required'; end if;
 if not exists(select from private.project_shared_chat_messages where project_id=p_project and organization_id=p_org and channel='branding' and role='user' and author_id=owner_id and body like 'Editable Figma handoff completed%' and position((study->>'title')||' v'||board.version::text in body)>0 and position(p_input->>'figma_file_key' in body)>0 and position('node-id='||replace(p_input->>'figma_node_id',':','-') in body)>0) then raise exception 'Verified Figma handoff receipt required'; end if;
 end if;
 select coalesce(jsonb_agg(x->>'url'),'[]'::jsonb) into paths from private.website_inventory_rows(p_org,p_project)x where x->>'url' like 'https://%';
 return jsonb_build_object('scope',jsonb_build_object('organization_id',p_org,'project_id',p_project,'page_id',page->>'id','work_item_id',p_input->>'work_item_id','page_url',page->>'url','page_revision',page->'revision'),
  'sources',jsonb_build_object('research',jsonb_build_object('reply_id',research.id,'run_id',research.evidence->>'ai_run_id','observed_at',research.evidence->'research'->>'observed_at','status','pending_review','checksum',encode(extensions.digest(research.body,'sha256'),'hex')),
   'moodboard',jsonb_strip_nulls(jsonb_build_object('version_id',board.id,'checksum',encode(extensions.digest(board.body,'sha256'),'hex'),'title',study->>'title','figma_file_key',p_input->>'figma_file_key','figma_node_id',p_input->>'figma_node_id','approval_id',approval.id)) || case when native then jsonb_build_object('source_mode','native') else '{}'::jsonb end),
  'allowed_paths',paths,'page',page-'brief','research_body',research.body,'research_evidence',research.evidence->'research','moodboard_body',board.body);
end;$$;

create or replace function public.website_page_design_sources(p_org uuid,p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare boards jsonb; cards jsonb;
begin
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 if not exists(select from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text) then raise insufficient_privilege; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'title',w.title)),'[]'::jsonb) into cards from private.website_page_work_links l join public.work_items w on w.id=l.work_id and w.project_id=l.project_id and w.deleted_at is null where l.project_id=p_project and l.page_id=p_page and l.kind='engagement_work_item';
 select coalesce(jsonb_agg(jsonb_build_object('version_id',v.id,'title',v.title,'version',v.version,'approval_id',a.id,'approval',a.body)),'[]'::jsonb) into boards
 from private.work_content_versions v join public.projects p on p.id=v.project_id
 join private.project_shared_chat_messages a on a.project_id=p.id and a.organization_id=p_org and a.channel='branding' and a.role='user' and a.author_id=p.owner_id and a.body like 'Owner approval%' and position(v.id::text in a.body)>0 and (position('approved for editable Figma handoff' in a.body)>0 or position('approved for native Website design' in a.body)>0) where v.project_id=p_project;
 return jsonb_build_object('cards',cards,'boards',boards,'research',public.read_website_page_research(p_org,p_project,p_page));
end;$$;

notify pgrst,'reload schema';
commit;

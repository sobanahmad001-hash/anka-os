begin;
set local lock_timeout='5s';

create table private.website_design_publication_sources(
 id uuid primary key, organization_id uuid not null,project_id uuid not null,engagement_id uuid not null,
 page_id uuid not null,reply_id uuid not null references private.project_shared_chat_messages,
 target_id uuid not null references private.website_publication_targets,
 proof jsonb not null check(jsonb_typeof(proof)='object' and octet_length(proof::text)<200000),
 created_by uuid not null references auth.users,created_at timestamptz not null default clock_timestamp(),
 foreign key(engagement_id,project_id,organization_id) references public.engagements(id,project_id,organization_id)
);
create table private.website_design_publication_qa(
 id uuid primary key, source_id uuid not null references private.website_design_publication_sources,
 evidence text not null check(length(evidence) between 1 and 2000),
 created_by uuid not null references auth.users,created_at timestamptz not null default clock_timestamp()
);
create table private.website_design_publication_approvals(
 id uuid primary key,qa_id uuid not null references private.website_design_publication_qa,
 created_by uuid not null references auth.users,created_at timestamptz not null default clock_timestamp()
);
alter table private.website_design_publication_sources enable row level security;
alter table private.website_design_publication_qa enable row level security;
alter table private.website_design_publication_approvals enable row level security;
revoke all on private.website_design_publication_sources,private.website_design_publication_qa,private.website_design_publication_approvals from public,anon,authenticated,service_role;
create index website_design_publication_page on private.website_design_publication_sources(project_id,page_id,created_at desc);
create index website_design_publication_qa_source on private.website_design_publication_qa(source_id,created_at desc);
create index website_design_publication_approval_qa on private.website_design_publication_approvals(qa_id,created_at desc);
create trigger website_design_publication_source_immutable before update or delete on private.website_design_publication_sources for each row execute function private.website_native_immutable();
create trigger website_design_publication_qa_immutable before update or delete on private.website_design_publication_qa for each row execute function private.website_native_immutable();
create trigger website_design_publication_approval_immutable before update or delete on private.website_design_publication_approvals for each row execute function private.website_native_immutable();

create function private.website_design_publication_current(o uuid,p uuid,e uuid,a uuid,sid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s private.website_design_publication_sources;m jsonb;d jsonb;page jsonb;approval private.website_design_draft_approvals;t jsonb;images jsonb;
begin
 perform private.website_publication_actor(o,p,e,a);
 if not exists(select from public.projects where id=p and organization_id=o and owner_id=a and archived_at is null) then raise insufficient_privilege;end if;
 select * into s from private.website_design_publication_sources where id=sid and organization_id=o and project_id=p and engagement_id=e and created_by=a;
 if not found then raise insufficient_privilege;end if;
 m:=s.proof->'manifest';t:=public.get_website_publication_target(o,p,e,a,s.target_id,null);
 select evidence->'design' into d from private.project_shared_chat_messages where id=s.reply_id and organization_id=o and project_id=p and channel='website' and (role='assistant' or (role='user' and evidence->>'action'='manual_design_edit'));
 select x into page from private.website_inventory_rows(o,p)x where x->>'id'=s.page_id::text;
 if d is null or page is null or d->>'status' is distinct from 'pending_review' or d->'scope' is distinct from m->'scope'
 or d->>'payload_checksum' is distinct from m->>'payload_checksum' or d->'scope'->'page_revision' is distinct from page->'revision'
 or d->'scope'->>'page_url' is distinct from page->>'url' or d->'scope'->>'page_id' is distinct from s.page_id::text
 or t->'target'->>'site_id' is distinct from m->>'site_id' or t->'target'->>'base_url' is distinct from m->>'origin'
 or not exists(select from private.website_page_work_links where project_id=p and page_id=s.page_id and kind='engagement_work_item' and work_id::text=m->'scope'->>'work_item_id')
 or not exists(select from public.work_items w where w.id::text=m->'scope'->>'work_item_id' and w.organization_id=o and w.engagement_id=e and w.deleted_at is null)
 then raise exception 'Saved design, canonical page card or publication target changed' using errcode='40001';end if;
 if exists(select from private.project_shared_chat_messages newer join private.project_shared_chat_messages original on original.id=s.reply_id
 where newer.project_id=p and newer.channel='website' and newer.evidence->'design'->'scope'->>'page_id'=s.page_id::text and (newer.created_at,newer.id)>(original.created_at,original.id)) then raise exception 'A newer page design exists; review that version before publication' using errcode='40001';end if;
 select * into approval from private.website_design_draft_approvals where id=(m->>'draft_approval_id')::uuid and reply_id=s.reply_id and organization_id=o and project_id=p and page_id=s.page_id and approved_by=a;
 if approval.id is null or approval.payload_checksum is distinct from m->>'payload_checksum' or approval.image_manifest is distinct from m->'reviewed_images' or approval.approved_at+interval '24 hours'<=clock_timestamp() then raise exception 'Exact current design preview approval required' using errcode='40001';end if;
 -- Compare selected media identity/content/alt text. Edge also revalidates full eligible image proofs before dispatch.
 select coalesce(jsonb_agg(jsonb_build_object('media_key',w.media_key,'output_id',coalesce(w.output_id,'wordpress:'||(w.site_media->>'site_id')||':'||(w.site_media->>'attachment_id')),'checksum',w.checksum,'alt_text',w.alt_text) order by w.media_key collate "C"),'[]'::jsonb) into images
 from private.website_design_image_placements w where w.organization_id=o and w.project_id=p and w.page_id=s.page_id and w.reply_id=s.reply_id and w.payload_checksum=m->>'payload_checksum';
 if images is distinct from (select coalesce(jsonb_agg(jsonb_build_object('media_key',x->>'media_key','output_id',x->>'output_id','checksum',x->>'checksum','alt_text',x->>'alt_text') order by (x->>'media_key') collate "C"),'[]'::jsonb) from jsonb_array_elements(m->'reviewed_images')x) then raise exception 'Reviewed page imagery changed' using errcode='40001';end if;
 return to_jsonb(s);
end;$$;

create function public.record_website_design_publication_source(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_source_id uuid,p_proof jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m jsonb:=p_proof->'manifest';s private.website_design_publication_sources;
begin
 perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
 if p_source_id is null or jsonb_typeof(p_proof) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_proof))<>3 or not p_proof?&array['manifest','source_sha256','renderer_sha256']
 or m->>'schema' is distinct from 'anka-page-design-publication-v1' or m->'scope'->>'organization_id' is distinct from p_organization_id::text or m->'scope'->>'project_id' is distinct from p_project_id::text
 or p_proof->>'source_sha256' is distinct from encode(extensions.digest(private.website_design_json(m),'sha256'),'hex') or coalesce(p_proof->>'renderer_sha256','')!~'^[a-f0-9]{64}$' then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_source_id::text,817));
 select * into s from private.website_design_publication_sources where id=p_source_id;
 if found then
 if s.created_by<>p_actor_id or s.proof is distinct from p_proof or s.organization_id<>p_organization_id or s.project_id<>p_project_id or s.engagement_id<>p_engagement_id then raise exception 'Original design source request differs';end if;
 else insert into private.website_design_publication_sources(id,organization_id,project_id,engagement_id,page_id,reply_id,target_id,proof,created_by)
 values(p_source_id,p_organization_id,p_project_id,p_engagement_id,(m->'scope'->>'page_id')::uuid,(m->>'reply_id')::uuid,(m->>'target_id')::uuid,p_proof,p_actor_id);end if;
 return private.website_design_publication_current(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_source_id);
end;$$;

create function public.accept_website_design_publication_qa(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_source_id uuid,p_request_id uuid,p_desktop boolean,p_mobile boolean,p_evidence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q private.website_design_publication_qa;
begin
 perform private.website_design_publication_current(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_source_id);
 if p_request_id is null or p_desktop is distinct from true or p_mobile is distinct from true or length(trim(coalesce(p_evidence,''))) not between 1 and 2000 then raise exception 'Explicit desktop and mobile QA with evidence required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,817));select * into q from private.website_design_publication_qa where id=p_request_id;
 if found then if q.source_id<>p_source_id or q.created_by<>p_actor_id or q.evidence<>trim(p_evidence) then raise exception 'Original QA request differs';end if;
 else insert into private.website_design_publication_qa(id,source_id,evidence,created_by) values(p_request_id,p_source_id,trim(p_evidence),p_actor_id) returning * into q;end if;
 return to_jsonb(q);
end;$$;

create function public.approve_website_design_publication(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_qa_id uuid,p_request_id uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q private.website_design_publication_qa;a private.website_design_publication_approvals;
begin
 select * into q from private.website_design_publication_qa where id=p_qa_id and created_by=p_actor_id;
 if q.id is null or q.created_at+interval '24 hours'<=clock_timestamp() or p_request_id is null or p_confirmed is distinct from true then raise exception 'Explicit current QA and separate publication approval required';end if;
 perform private.website_design_publication_current(p_organization_id,p_project_id,p_engagement_id,p_actor_id,q.source_id);
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,817));select * into a from private.website_design_publication_approvals where id=p_request_id;
 if found then if a.qa_id<>p_qa_id or a.created_by<>p_actor_id then raise exception 'Original publication approval differs';end if;
 else insert into private.website_design_publication_approvals(id,qa_id,created_by) values(p_request_id,p_qa_id,p_actor_id) returning * into a;end if;
 return to_jsonb(a);
end;$$;

alter function public.get_website_publication_sources(uuid,uuid,uuid,uuid,jsonb) rename to get_website_publication_package_sources;
create function public.get_website_publication_sources(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_pages jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item jsonb;s jsonb;m jsonb;q private.website_design_publication_qa;a private.website_design_publication_approvals;
begin
 if p_pages->0->>'source_kind' is distinct from 'website_design' then return public.get_website_publication_package_sources(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_pages);end if;
 if jsonb_array_length(p_pages)<>1 then raise exception 'One exact saved design required';end if;item:=p_pages->0;
 if (select count(*) from jsonb_object_keys(item))<>4 or not item?&array['source_kind','source_id','qa_receipt_id','approval_id'] then raise invalid_parameter_value;end if;
 s:=private.website_design_publication_current(p_organization_id,p_project_id,p_engagement_id,p_actor_id,(item->>'source_id')::uuid);m:=s->'proof'->'manifest';
 select * into q from private.website_design_publication_qa where id=(item->>'qa_receipt_id')::uuid and source_id=(s->>'id')::uuid and created_by=p_actor_id;
 select * into a from private.website_design_publication_approvals where id=(item->>'approval_id')::uuid and qa_id=q.id and created_by=p_actor_id;
 if q.id is null or a.id is null or q.created_at+interval '24 hours'<=clock_timestamp() or a.created_at+interval '24 hours'<=clock_timestamp() then raise exception 'Current exact saved QA and separate publication approval required';end if;
 return jsonb_build_object('source_kind','website_design','native_design',s->'proof','site_version_id',m->>'reply_id','pages',jsonb_build_array(jsonb_build_object(
 'page_id',s->>'page_id','page_key',m->'page'->>'path','path',m->'page'->>'path','job_id',s->>'id','package_sha256',s->'proof'->>'source_sha256','source_review_sha256',s->'proof'->>'source_sha256','site_version_id',m->>'reply_id',
 'qa',jsonb_build_object('kind','website_design','receipt_id',q.id,'reply_id',m->>'reply_id','page_id',s->>'page_id','source_sha256',s->'proof'->>'source_sha256','current',true),
 'release_approval',jsonb_build_object('kind','website_design','id',a.id,'qa_receipt_id',q.id,'reply_id',m->>'reply_id','decision','approved','current',true))));
end;$$;

-- Manual inventory pages already own canonical Work cards; do not create duplicate registry pages.
create function public.website_design_publication_context(p_org uuid,p_project uuid,p_page uuid,p_reply uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare source jsonb;e uuid;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 select w.engagement_id into strict e from public.work_items w join public.engagements g on g.id=w.engagement_id and g.organization_id=w.organization_id
 where w.id::text=source->'design'->'scope'->>'work_item_id' and w.organization_id=p_org and g.project_id=p_project and w.deleted_at is null;
 perform private.website_publication_actor(p_org,p_project,e,auth.uid());
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'engagement_id',e,'page_id',p_page,'reply_id',p_reply);
end;$$;
revoke all on function public.website_design_publication_context(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.website_design_publication_context(uuid,uuid,uuid,uuid) to authenticated;

create function public.get_website_design_publication_status(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_page_id uuid,p_reply_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sources jsonb;history jsonb;
begin
 perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into sources from (
 select s.id,s.target_id,s.created_at,s.proof,q.id qa_receipt_id,q.evidence,q.created_at qa_created_at,a.id approval_id,a.created_at approved_at
 from private.website_design_publication_sources s
 left join lateral(select * from private.website_design_publication_qa where source_id=s.id and created_by=p_actor_id order by created_at desc,id desc limit 1)q on true
 left join lateral(select * from private.website_design_publication_approvals where qa_id=q.id and created_by=p_actor_id order by created_at desc,id desc limit 1)a on true
 where s.organization_id=p_organization_id and s.project_id=p_project_id and s.engagement_id=p_engagement_id and s.page_id=p_page_id and s.reply_id=p_reply_id and s.created_by=p_actor_id
 order by s.created_at desc,s.id desc limit 20)x;
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into history from (
 select c.request_id,c.created_at,coalesce(z.outcome,'uncertain') status,z.receipt
 from private.website_publication_commands c join private.website_publication_reviews r on r.id=c.review_id join private.website_publication_targets t on t.id=r.target_id left join private.website_publication_results z on z.command_id=c.id
 where c.created_by=p_actor_id and t.organization_id=p_organization_id and t.project_id=p_project_id and t.engagement_id=p_engagement_id
 and r.snapshot->>'site_version_id'=p_reply_id::text and r.snapshot->'pages'->0->>'page_id'=p_page_id::text and r.snapshot->'pages'->0->'qa'->>'kind'='website_design'
 order by c.created_at desc,c.id desc limit 20)x;
 return jsonb_build_object('organization_id',p_organization_id,'project_id',p_project_id,'engagement_id',p_engagement_id,'page_id',p_page_id,'reply_id',p_reply_id,'sources',sources,'history',history);
end;$$;
revoke all on function public.get_website_design_publication_status(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_website_design_publication_status(uuid,uuid,uuid,uuid,uuid,uuid) to service_role;

alter function private.website_publication_registry_snapshot(jsonb) rename to website_publication_registry_snapshot_packages;
create function private.website_publication_registry_snapshot(snapshot jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin if snapshot->'pages'->0->'qa'->>'kind'='website_design' then return '[]'::jsonb;end if;return private.website_publication_registry_snapshot_packages(snapshot);end;$$;
alter function private.website_publication_project_registry(uuid,jsonb,uuid) rename to website_publication_project_registry_packages;
create function private.website_publication_project_registry(rid uuid,state jsonb,actor uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.website_publication_reviews;
begin select * into r from private.website_publication_reviews where id=rid;
 if r.snapshot->'pages'->0->'qa'->>'kind'='website_design' or (r.kind='rollback' and exists(select from private.website_publication_commands c join private.website_publication_reviews original on original.id=c.review_id where c.id=r.publication_command_id and original.snapshot->'pages'->0->'qa'->>'kind'='website_design')) then return jsonb_build_object('status','not_required','before','[]'::jsonb,'after','[]'::jsonb);end if;
 return private.website_publication_project_registry_packages(rid,state,actor);end;$$;

do $$declare f record;begin for f in select oid::regprocedure signature,pronamespace='public'::regnamespace exposed from pg_proc where pronamespace in ('public'::regnamespace,'private'::regnamespace) and proname in ('website_design_publication_current','record_website_design_publication_source','accept_website_design_publication_qa','approve_website_design_publication','get_website_publication_sources','website_publication_registry_snapshot','website_publication_project_registry') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
 if f.exposed then execute format('grant execute on function %s to service_role',f.signature);end if;
 end loop;end;$$;
notify pgrst,'reload schema';
commit;


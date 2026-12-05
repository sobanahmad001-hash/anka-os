begin;
set local lock_timeout='5s';
-- Approval is additive: the original AI proposal/research remains immutable.
create table private.website_design_draft_approvals (
 id uuid primary key,
 organization_id uuid not null,
 project_id uuid not null,
 page_id uuid not null,
 reply_id uuid not null references private.project_shared_chat_messages(id),
 payload_checksum text not null check(payload_checksum ~ '^[0-9a-f]{64}$'),
 desktop_url text not null,
 mobile_url text not null,
 approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null default clock_timestamp(),
 target_id uuid not null references private.hybrid_wordpress_draft_targets(id),
 foreign key(project_id,organization_id) references public.projects(id,organization_id)
);
alter table private.website_design_draft_approvals enable row level security;
revoke all on private.website_design_draft_approvals from public,anon,authenticated,service_role;
create index website_design_approval_project on private.website_design_draft_approvals(project_id,organization_id);
create index website_design_approval_actor on private.website_design_draft_approvals(approved_by);
create index website_design_approval_reply on private.website_design_draft_approvals(reply_id,approved_at desc);
create index website_design_approval_target on private.website_design_draft_approvals(target_id);

create function private.website_design_draft_source(p_org uuid,p_project uuid,p_page uuid,p_reply uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.project_shared_chat_messages; design jsonb; page jsonb;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 select * into strict source from private.project_shared_chat_messages where id=p_reply and organization_id=p_org and project_id=p_project and channel='website' and role='assistant';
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
revoke all on function private.website_design_draft_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.approve_website_design_draft(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_request uuid,p_checksum text,p_desktop_url text,p_mobile_url text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; approval private.website_design_draft_approvals; frame text; saved jsonb; target private.hybrid_wordpress_draft_targets;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 -- Reuse only the inspected receiver identity, never its OAuth/disposable grant.
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item' and t.card_id::text=source->'design'->'scope'->>'work_item_id' and t.user_id=auth.uid() and t.revoked_at is null and t.verified_at<=now() and t.verified_at>now()-interval '7 days';
 perform pg_advisory_xact_lock(hashtextextended(p_reply::text,0));
 if p_request is null or p_checksum is distinct from source->'design'->>'payload_checksum' or p_desktop_url is not distinct from p_mobile_url then raise exception 'Exact design checksum and two distinct frames required'; end if;
 foreach frame in array array[p_desktop_url,p_mobile_url] loop
  if frame is null or frame !~ '^https://www[.]figma[.]com/design/[A-Za-z0-9]{10,80}/[^?]*[?]node-id=[0-9]+-[0-9]+$'
   or not exists(select from private.work_asset_pins pin join private.work_asset_urls u on u.id=pin.asset_id and u.project_id=pin.project_id
    where pin.project_id=p_project and pin.card_kind='engagement_work_item' and pin.card_id::text=source->'design'->'scope'->>'work_item_id' and pin.asset_kind='link' and u.url=frame)
  then raise exception 'Select desktop and mobile Figma links already attached to this page card'; end if;
 end loop;
 select * into approval from private.website_design_draft_approvals where reply_id=p_reply and payload_checksum=p_checksum and desktop_url=p_desktop_url and mobile_url=p_mobile_url and approved_at>now()-interval '24 hours' order by approved_at desc limit 1;
 if found then return to_jsonb(approval); end if;
 if exists(select from private.website_design_draft_approvals where id=p_request) then raise exception 'Approval request already used'; end if;
 saved:=public.send_project_shared_chat(p_org,p_project,'website',p_request,
  'Owner approval for WordPress draft only · saved Website design '||p_reply::text||E'\nChecksum: '||p_checksum||E'\nDesktop: '||p_desktop_url||E'\nMobile: '||p_mobile_url||E'\nUse the exact saved design. No public publication or homepage switch.');
 insert into private.website_design_draft_approvals(id,organization_id,project_id,page_id,reply_id,payload_checksum,desktop_url,mobile_url,approved_by,target_id)
 values(p_request,p_org,p_project,p_page,p_reply,p_checksum,p_desktop_url,p_mobile_url,auth.uid(),target.id) returning * into approval;
 return to_jsonb(approval);
end;$$;
revoke all on function public.approve_website_design_draft(uuid,uuid,uuid,uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.approve_website_design_draft(uuid,uuid,uuid,uuid,uuid,text,text,text) to authenticated;

-- Source/evidence only. This RPC does NOT authorize a WordPress write or reuse a QA grant.
create function public.read_website_design_draft(p_org uuid,p_project uuid,p_page uuid,p_reply uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; approvals jsonb; frames jsonb;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 select coalesce(jsonb_agg(to_jsonb(a) order by a.approved_at desc),'[]'::jsonb) into approvals from private.website_design_draft_approvals a where a.reply_id=p_reply and a.organization_id=p_org and a.project_id=p_project and a.page_id=p_page and a.payload_checksum=source->'design'->>'payload_checksum';
 select coalesce(jsonb_agg(u.url order by u.url),'[]'::jsonb) into frames from private.work_asset_pins pin join private.work_asset_urls u on u.id=pin.asset_id and u.project_id=pin.project_id
 where pin.project_id=p_project and pin.card_kind='engagement_work_item' and pin.card_id::text=source->'design'->'scope'->>'work_item_id' and pin.asset_kind='link' and u.url ~ '^https://www[.]figma[.]com/design/';
 return source||jsonb_build_object('approvals',approvals,'frames',frames,'publication_allowed',false);
end;$$;
revoke all on function public.read_website_design_draft(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_website_design_draft(uuid,uuid,uuid,uuid) to authenticated;

create function public.website_design_wordpress_scope(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_approval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; approval private.website_design_draft_approvals; target private.hybrid_wordpress_draft_targets;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 select * into strict approval from private.website_design_draft_approvals a where a.id=p_approval and a.organization_id=p_org and a.project_id=p_project and a.page_id=p_page and a.reply_id=p_reply and a.approved_by=auth.uid() and a.payload_checksum=source->'design'->>'payload_checksum' and a.approved_at>now()-interval '24 hours';
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.id=approval.target_id and t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item' and t.card_id::text=source->'design'->'scope'->>'work_item_id' and t.user_id=auth.uid() and t.revoked_at is null and t.verified_at<=now() and t.verified_at>now()-interval '7 days'
 and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=t.verified_by and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'));
 perform private.work_asset_card(p_org,p_project,target.card_kind,target.card_id,true);
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',target.card_kind,'card_id',target.card_id,'target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'draft_only',true,'target_environment','approved_design','approval_id',approval.id,'payload_checksum',approval.payload_checksum);
exception when no_data_found then raise insufficient_privilege;
end;$$;
revoke all on function public.website_design_wordpress_scope(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.website_design_wordpress_scope(uuid,uuid,uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

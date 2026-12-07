begin;
set local lock_timeout = '5s';

alter table private.website_design_draft_approvals
 add column review_mode text not null default 'figma',
 add column renderer_version text,
 add column image_manifest jsonb,
 alter column desktop_url drop not null,
 alter column mobile_url drop not null,
 add constraint website_design_review_evidence check (
   (review_mode='figma' and desktop_url is not null and mobile_url is not null and renderer_version is null)
   or (review_mode='native' and desktop_url is null and mobile_url is null and renderer_version is not null
       and image_manifest is not null and jsonb_typeof(image_manifest)='array' and renderer_version='anka-native-desktop-mobile-v1')
 );

create function private.website_design_active_draft_grant(t private.hybrid_wordpress_draft_targets)
returns boolean language sql stable security definer set search_path='' as $grant$
 select exists (
   select from private.hybrid_wordpress_grants g
   where (g.user_id,g.client_id,g.organization_id,g.project_id,g.card_kind,g.card_id,g.draft_target_id) =
     (t.user_id,t.client_id,t.organization_id,t.project_id,t.card_kind,t.card_id,t.id)
   and g.user_id=auth.uid() and g.target_id is null and g.revoked_at is null
   and g.expires_at>now() and g.expires_at<=t.verified_at+interval '7 days'
 );
$grant$;
revoke all on function private.website_design_active_draft_grant(private.hybrid_wordpress_draft_targets) from public,anon,authenticated,service_role;
create function public.approve_native_website_design_draft(
 p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_request uuid,p_checksum text,p_renderer_version text,p_reviewed_placements jsonb
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 source jsonb;
 images jsonb:='[]'::jsonb;
 target private.hybrid_wordpress_draft_targets;
 approval private.website_design_draft_approvals;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select 1 from public.projects where id=p_project and organization_id=p_org
   and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 if source#>>'{design,sources,moodboard,source_mode}' is distinct from 'native'
   or p_request is null or p_checksum is distinct from source#>>'{design,payload_checksum}'
   or p_renderer_version is distinct from 'anka-native-desktop-mobile-v1' then
   raise exception 'Exact saved native homepage preview required';
 end if;
 if exists(select from jsonb_array_elements(source#>'{design,proposal,media}') m where m->>'kind'='photo_placement') then
   images:=public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum)->'placements';
 end if;
 if images is distinct from p_reviewed_placements then raise exception 'Selected images changed; review the preview again'; end if;
 select * into strict target from private.hybrid_wordpress_draft_targets t
 where t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item'
  and t.card_id::text=source#>>'{design,scope,work_item_id}' and t.user_id=auth.uid()
  and t.revoked_at is null and t.verified_at<=now() and t.verified_at>now()-interval '7 days'
  and private.website_design_active_draft_grant(t)
  and exists(select 1 from public.organization_memberships m where m.organization_id=t.organization_id
    and m.user_id=t.verified_by and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'));
 perform pg_advisory_xact_lock(hashtextextended(p_reply::text,0));
 select * into approval from private.website_design_draft_approvals a where a.reply_id=p_reply and a.payload_checksum=p_checksum
  and a.review_mode='native' and a.image_manifest=images and a.renderer_version=p_renderer_version and a.target_id=target.id
  and a.approved_by=auth.uid() and a.approved_at>now()-interval '24 hours' order by a.approved_at desc limit 1;
 if found then return to_jsonb(approval); end if;
 perform public.send_project_shared_chat(p_org,p_project,'website',p_request,
   'Owner approved the saved native desktop and mobile Website preview for a WordPress draft.'||E'\nSaved design '||
   p_reply::text||E'\nChecksum '||p_checksum||E'\nRenderer '||p_renderer_version);
 insert into private.website_design_draft_approvals(id,organization_id,project_id,page_id,reply_id,payload_checksum,
   approved_by,target_id,review_mode,renderer_version,image_manifest)
 values(p_request,p_org,p_project,p_page,p_reply,p_checksum,auth.uid(),target.id,'native',p_renderer_version,images)
 returning * into approval;
 return to_jsonb(approval);
end;
$function$;
revoke all on function public.approve_native_website_design_draft(uuid,uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.approve_native_website_design_draft(uuid,uuid,uuid,uuid,uuid,text,text,jsonb) to authenticated;
create or replace function public.website_design_wordpress_scope(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_approval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb;
 images jsonb:='[]'::jsonb; approval private.website_design_draft_approvals; target private.hybrid_wordpress_draft_targets;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
 select * into strict approval from private.website_design_draft_approvals a where a.id=p_approval and a.organization_id=p_org and a.project_id=p_project and a.page_id=p_page and a.reply_id=p_reply and a.approved_by=auth.uid() and a.payload_checksum=source->'design'->>'payload_checksum' and a.approved_at>now()-interval '24 hours';
 if approval.review_mode='native' and exists(select from jsonb_array_elements(source#>'{design,proposal,media}') m where m->>'kind'='photo_placement') then
   images:=public.website_design_image_placements(p_org,p_project,p_page,p_reply,approval.payload_checksum)->'placements';
 end if;
 if approval.review_mode='native' and images is distinct from approval.image_manifest then raise exception 'Selected images changed; review the preview again'; end if;
 select * into strict target from private.hybrid_wordpress_draft_targets t where t.id=approval.target_id and t.organization_id=p_org and t.project_id=p_project and t.card_kind='engagement_work_item' and t.card_id::text=source->'design'->'scope'->>'work_item_id' and t.user_id=auth.uid() and t.revoked_at is null and t.verified_at<=now() and t.verified_at>now()-interval '7 days'
 and (approval.review_mode <> 'native' or private.website_design_active_draft_grant(t)) and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=t.verified_by and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'));
 perform private.work_asset_card(p_org,p_project,target.card_kind,target.card_id,true);
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',target.card_kind,'card_id',target.card_id,'target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'draft_only',true,'target_environment','approved_design','approval_id',approval.id,'payload_checksum',approval.payload_checksum);
exception when no_data_found then raise insufficient_privilege;
end;$$;
notify pgrst,'reload schema';
commit;

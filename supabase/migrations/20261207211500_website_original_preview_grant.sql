begin;
set local lock_timeout='5s';
create or replace function public.website_design_media_library_scope(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;t private.hybrid_wordpress_draft_targets;
begin
 s:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 if s#>>'{design,payload_checksum}' is distinct from p_checksum or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege;end if;
 select * into strict t from private.hybrid_wordpress_draft_targets x where x.project_id=p_project and x.organization_id=p_org
 and x.user_id=auth.uid() and x.card_kind='engagement_work_item' and x.card_id::text=s#>>'{design,scope,work_item_id}'
 and private.website_design_active_draft_grant(x) and x.revoked_at is null and x.verified_at<=now() and x.verified_at>now()-interval '7 days'
 and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=x.verified_by and m.status='active' and m.member_kind='team' and m.role in('system_owner','operations_admin'));
 return jsonb_build_object('site_id',t.site_id,'origin',t.base_url,'card_id',t.card_id);
end;$$;
notify pgrst,'reload schema';
commit;

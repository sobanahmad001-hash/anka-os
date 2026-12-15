begin;

CREATE OR REPLACE FUNCTION public.resolve_paired_page_draft(p_org uuid, p_project uuid, p_page uuid, p_version uuid, p_actor uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare old_claims text:=current_setting('request.jwt.claims',true); offer jsonb; requested private.website_publication_targets;
  prior_ids uuid[];
  t private.website_publication_targets; cred jsonb; password text; binding private.website_paired_page_drafts;
begin
  if p_actor is null then raise insufficient_privilege; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
  offer:=public.website_paired_draft_offer(p_org,p_project,p_page,p_version);
  select * into strict requested from private.website_publication_targets
    where id=p_target and project_id=p_project and organization_id=p_org;
  -- The offer and the credential resolver both independently verify the current target.
  select v.* into strict t from private.website_publication_targets v
    join jsonb_array_elements(offer->'sites') s on s->>'id'=v.id::text
    where (v.organization_id,v.project_id,v.engagement_id,v.connection_id,v.connection_revision,v.site_id,v.base_url,v.created_by)
         =(requested.organization_id,requested.project_id,requested.engagement_id,requested.connection_id,
           requested.connection_revision,requested.site_id,requested.base_url,requested.created_by);
  -- The provisioning principal must still be authorized for its exact paired connection.
  cred:=public.get_website_publication_target(p_org,p_project,t.engagement_id,t.created_by,t.id,null)->'connection';
  if cred->'project_publication' is distinct from 'true'::jsonb then raise insufficient_privilege; end if;
  password:=public.read_project_wordpress_publication_password(p_org,p_project,t.engagement_id,t.created_by,t.connection_id);
  -- Only discovery of the original private post crosses capability-only target revisions.
  -- Replacing the connection or its credentials, changing site, or changing the owner requires new consent.
  select array_agg(b.draft_target) into prior_ids from private.website_paired_page_drafts b
    join private.website_publication_targets v on v.id=b.publication_target
    where b.page_id=p_page and b.owner_id=p_actor
      and (v.organization_id,v.project_id,v.engagement_id,v.connection_id,v.connection_revision,v.site_id,v.base_url,v.created_by)
         =(t.organization_id,t.project_id,t.engagement_id,t.connection_id,t.connection_revision,t.site_id,t.base_url,t.created_by)
      and not exists(select from private.website_publication_targets middle
        where middle.connection_id=t.connection_id and middle.version_number between v.version_number and t.version_number
          and (middle.organization_id,middle.project_id,middle.engagement_id,middle.connection_revision,middle.site_id,middle.base_url,middle.created_by)
              is distinct from (t.organization_id,t.project_id,t.engagement_id,t.connection_revision,t.site_id,t.base_url,t.created_by));
  if cardinality(prior_ids)>1 then raise exception 'Choose the original private draft.'; end if;
  select * into binding from private.website_paired_page_drafts where draft_target=prior_ids[1];
  if p_target<>t.id and binding.publication_target is distinct from p_target then raise insufficient_privilege; end if;
  if binding.draft_target is not null and (binding.path,binding.card_id::text) is distinct from (offer->>'path',offer#>>'{scope,card_id}') then raise insufficient_privilege; end if;
  if binding.draft_target is not null and exists(select from private.hybrid_wordpress_draft_targets h
    join private.hybrid_wordpress_grants g on g.draft_target_id=h.id where h.id=binding.draft_target and (h.revoked_at is not null or g.revoked_at is not null)) then raise insufficient_privilege; end if;
  if exists(select from private.hybrid_wordpress_draft_targets h join private.hybrid_wordpress_grants g on g.draft_target_id=h.id
    where h.id is distinct from binding.draft_target and h.organization_id=p_org and h.project_id=p_project and h.user_id=p_actor
      and h.card_kind='engagement_work_item' and h.card_id::text=offer#>>'{scope,card_id}' and h.revoked_at is null and g.revoked_at is null and g.expires_at>now())
  then raise exception 'This Work card already has a different active draft.'; end if;
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  return jsonb_build_object('authority',(offer-'sites'-'url')||jsonb_build_object('site_id',t.site_id,'post_id',binding.post_id),
    'origin',t.base_url,'username',cred->>'username','password',password,'draft_id',binding.draft_target,'current_target_id',t.id);
end; $function$;

CREATE OR REPLACE FUNCTION public.record_paired_page_draft(p_org uuid, p_project uuid, p_page uuid, p_version uuid, p_actor uuid, p_target uuid, p_receipt jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v jsonb; a jsonb; expected jsonb; post bigint; verification timestamptz:=statement_timestamp();
 t private.website_publication_targets; d private.hybrid_wordpress_draft_targets; client uuid; prior private.website_paired_page_drafts;
begin
  perform pg_advisory_xact_lock(hashtextextended('paired-page-draft:'||p_project::text||':'||p_page::text,0));
  v:=public.resolve_paired_page_draft(p_org,p_project,p_page,p_version,p_actor,p_target); a:=v->'authority';
  select * into strict t from private.website_publication_targets where id=(v->>'current_target_id')::uuid;
  expected:=jsonb_build_object('protocol','anka-drafts-v1','scope',a->'scope','origin',v->>'origin',
    'site_id',t.site_id,'draft_only',true,'can_publish',false,'can_edit_pages',false);
  if p_receipt->'identity' is distinct from expected or p_receipt->>'status' is distinct from 'draft' or
     p_receipt->>'path' is distinct from a->>'path' or p_receipt->>'page_id' is distinct from p_page::text or
     coalesce(p_receipt->>'post_id','')!~'^[1-9][0-9]{0,14}$' then raise exception 'Private draft proof differs'; end if;
  post:=(p_receipt->>'post_id')::bigint;
  select * into prior from private.website_paired_page_drafts where draft_target=(v->>'draft_id')::uuid
    and page_id=p_page and owner_id=p_actor for update;
  if prior.draft_target is not null then
    if prior.post_id<>post then raise exception 'Original private post changed'; end if;
    select * into strict d from private.hybrid_wordpress_draft_targets where id=prior.draft_target and revoked_at is null;
    if exists(select from private.hybrid_wordpress_grants where draft_target_id=d.id and revoked_at is not null) then raise insufficient_privilege; end if;
    update private.hybrid_wordpress_draft_targets set verified_at=verification,verified_by=t.created_by where id=d.id;
  else
    if exists(select from private.hybrid_wordpress_draft_targets h join private.hybrid_wordpress_grants g on g.draft_target_id=h.id
      where h.project_id=p_project and h.user_id=p_actor and h.card_id=(a#>>'{scope,card_id}')::uuid and h.card_kind='engagement_work_item'
      and h.revoked_at is null and g.revoked_at is null and g.expires_at>now()) then raise exception 'This card already uses another active draft'; end if;
    client:=gen_random_uuid();
    insert into private.hybrid_wordpress_draft_targets(organization_id,project_id,user_id,client_id,card_kind,card_id,site_id,base_url,identity,verified_by,verified_at)
    values(p_org,p_project,p_actor,client,'engagement_work_item',(a#>>'{scope,card_id}')::uuid,t.site_id,t.base_url,expected,t.created_by,verification) returning * into d;
    insert into private.website_paired_page_drafts values(d.id,t.id,p_page,post,p_actor,d.card_id,a->>'path');
  end if;
  insert into private.hybrid_wordpress_grants(user_id,client_id,organization_id,project_id,card_kind,card_id,draft_target_id,expires_at)
  values(p_actor,d.client_id,p_org,p_project,d.card_kind,d.card_id,d.id,verification+interval '7 days')
  on conflict(user_id,client_id,project_id,card_kind,card_id) do update set expires_at=excluded.expires_at
    where private.hybrid_wordpress_grants.draft_target_id=excluded.draft_target_id and private.hybrid_wordpress_grants.revoked_at is null;
  return jsonb_build_object('draft_id',d.id,'post_id',post,'path',a->>'path','origin',t.base_url);
end; $function$;

notify pgrst,'reload schema';
commit;

begin;
create table private.website_paired_page_drafts (
  draft_target uuid primary key references private.hybrid_wordpress_draft_targets(id),
  publication_target uuid not null references private.website_publication_targets(id),
  page_id uuid not null, post_id bigint not null check(post_id>0),
  owner_id uuid not null references auth.users(id), card_id uuid not null, path text not null,
  unique(publication_target,page_id,owner_id), unique(publication_target,post_id,owner_id)
);
alter table private.website_paired_page_drafts enable row level security;
revoke all on private.website_paired_page_drafts from public,anon,authenticated,service_role;

create function public.website_paired_draft_offer(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; page jsonb; sites jsonb;
begin
  if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege; end if;
  perform private.website_write_authorized(p_org,p_project);
  source:=private.website_figma_source(p_org,p_project,p_page,p_version);
  select x into strict page from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text;
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'site_id',t.site_id,'origin',t.base_url,'engagement',t.engagement_id)),'[]') into sites
  from private.website_publication_targets t
  join private.project_wordpress_publication_credentials c on c.connection_id=t.connection_id and c.organization_id=t.organization_id
    and c.project_id=t.project_id and c.engagement_id=t.engagement_id and c.site_id=t.site_id and c.origin=t.base_url
  join public.integration_connections i on i.id=t.connection_id and i.organization_id=p_org and i.updated_at=t.connection_revision
    and i.status='verified' and i.archived_at is null and i.last_check_status='passed'
  where t.organization_id=p_org and t.project_id=p_project
    and (page->>'url'=t.base_url or starts_with(page->>'url',t.base_url||'/'))
    and not exists(select from private.website_publication_targets newer where newer.connection_id=t.connection_id and newer.version_number>t.version_number);
  return jsonb_build_object('page_id',p_page,'scope',jsonb_build_object('organization_id',p_org,'project_id',p_project,
    'card_kind','engagement_work_item','card_id',source#>>'{evidence,work_item_id}'),'title',left(coalesce(nullif(page->>'title',''),page->>'path'),240),
    'path',page->>'path','url',page->>'url','sites',sites);
end; $$;

-- Execute only as the server after authenticating the actual owner. Return credentials only to the fixed Edge transport.
create function public.resolve_paired_page_draft(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_actor uuid,p_target uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_claims text:=current_setting('request.jwt.claims',true); offer jsonb; site jsonb;
  t private.website_publication_targets; cred jsonb; password text; binding private.website_paired_page_drafts;
begin
  if p_actor is null then raise insufficient_privilege; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
  offer:=public.website_paired_draft_offer(p_org,p_project,p_page,p_version);
  select x into strict site from jsonb_array_elements(offer->'sites') x where x->>'id'=p_target::text;
  select * into strict t from private.website_publication_targets where id=p_target and project_id=p_project and organization_id=p_org;
  -- The provisioning principal must still be authorized for its exact paired connection.
  cred:=public.get_website_publication_target(p_org,p_project,t.engagement_id,t.created_by,t.id,null)->'connection';
  if cred->'project_publication' is distinct from 'true'::jsonb then raise insufficient_privilege; end if;
  password:=public.read_project_wordpress_publication_password(p_org,p_project,t.engagement_id,t.created_by,t.connection_id);
  select * into binding from private.website_paired_page_drafts where publication_target=t.id and page_id=p_page and owner_id=p_actor;
  if binding.draft_target is not null and (binding.path,binding.card_id::text) is distinct from (offer->>'path',offer#>>'{scope,card_id}') then raise insufficient_privilege; end if;
  if binding.draft_target is not null and exists(select from private.hybrid_wordpress_draft_targets h
    join private.hybrid_wordpress_grants g on g.draft_target_id=h.id where h.id=binding.draft_target and (h.revoked_at is not null or g.revoked_at is not null)) then raise insufficient_privilege; end if;
  if exists(select from private.hybrid_wordpress_draft_targets h join private.hybrid_wordpress_grants g on g.draft_target_id=h.id
    where h.id is distinct from binding.draft_target and h.organization_id=p_org and h.project_id=p_project and h.user_id=p_actor
      and h.card_kind='engagement_work_item' and h.card_id::text=offer#>>'{scope,card_id}' and h.revoked_at is null and g.revoked_at is null and g.expires_at>now())
  then raise exception 'This Work card already has a different active draft.'; end if;
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  return jsonb_build_object('authority',(offer-'sites'-'url')||jsonb_build_object('site_id',t.site_id,'post_id',binding.post_id),
    'origin',t.base_url,'username',cred->>'username','password',password,'draft_id',binding.draft_target);
end; $$;

create function public.record_paired_page_draft(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_actor uuid,p_target uuid,p_receipt jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v jsonb; a jsonb; expected jsonb; post bigint; verification timestamptz:=statement_timestamp();
 t private.website_publication_targets; d private.hybrid_wordpress_draft_targets; client uuid; prior private.website_paired_page_drafts;
begin
  perform pg_advisory_xact_lock(hashtextextended('paired-page-draft:'||p_project::text||':'||p_page::text,0));
  v:=public.resolve_paired_page_draft(p_org,p_project,p_page,p_version,p_actor,p_target); a:=v->'authority';
  select * into strict t from private.website_publication_targets where id=p_target;
  expected:=jsonb_build_object('protocol','anka-drafts-v1','scope',a->'scope','origin',v->>'origin',
    'site_id',t.site_id,'draft_only',true,'can_publish',false,'can_edit_pages',false);
  if p_receipt->'identity' is distinct from expected or p_receipt->>'status' is distinct from 'draft' or
     p_receipt->>'path' is distinct from a->>'path' or p_receipt->>'page_id' is distinct from p_page::text or
     coalesce(p_receipt->>'post_id','')!~'^[1-9][0-9]{0,14}$' then raise exception 'Private draft proof differs'; end if;
  post:=(p_receipt->>'post_id')::bigint;
  select * into prior from private.website_paired_page_drafts where publication_target=t.id and page_id=p_page and owner_id=p_actor for update;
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
end; $$;

-- Keep the original approval and seven-day grant checks in a single implementation.
alter function public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) set schema private;
revoke all on function private.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
create function public.website_figma_execution_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid,p_approval uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; binding private.website_paired_page_drafts;
begin
  result:=private.website_figma_execution_source(p_org,p_project,p_page,p_version,p_approval);
  select * into binding from private.website_paired_page_drafts where draft_target=(result#>>'{grant,target_id}')::uuid and owner_id=auth.uid() and page_id=p_page;
  if found then result:=jsonb_set(result,'{grant}',(result->'grant')||jsonb_build_object('paired_target',binding.publication_target,'post_id',binding.post_id)); end if;
  return result;
end; $$;
revoke all on function public.website_paired_draft_offer(uuid,uuid,uuid,uuid),public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid),
 public.resolve_paired_page_draft(uuid,uuid,uuid,uuid,uuid,uuid),public.record_paired_page_draft(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.website_paired_draft_offer(uuid,uuid,uuid,uuid),public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.resolve_paired_page_draft(uuid,uuid,uuid,uuid,uuid,uuid),public.record_paired_page_draft(uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;

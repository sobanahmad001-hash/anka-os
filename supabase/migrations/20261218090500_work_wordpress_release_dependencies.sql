begin;

-- The private draft receiver can retain a post across capability-only rechecks.
-- Project Work needs its identity only, never the broker's WordPress credentials.
create function private.sphere_same_wordpress_binding(previous_id uuid,current_id uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select from private.website_publication_targets old
 join private.website_publication_targets cur on cur.id=current_id
 where old.id=previous_id and (old.id=cur.id or (
   old.connection_id=cur.connection_id and old.version_number<cur.version_number and
   (select count(*) from private.website_publication_targets t where t.connection_id=cur.connection_id
      and t.version_number between old.version_number and cur.version_number)
      =1+cur.version_number-old.version_number and
   not exists(select from private.website_publication_targets t where t.connection_id=cur.connection_id
     and t.version_number between old.version_number and cur.version_number
     and (t.organization_id,t.project_id,t.engagement_id,t.connection_revision,t.site_id,t.base_url,t.created_by)
       is distinct from (cur.organization_id,cur.project_id,cur.engagement_id,cur.connection_revision,cur.site_id,cur.base_url,cur.created_by))
 )))
$$;

create function private.sphere_saved_wordpress_draft(target uuid,page_ids uuid[],page_path text)
returns jsonb language sql stable set search_path='' as $$
 with candidates as (
  select d.*,t.project_id,t.organization_id,t.site_id,t.base_url
  from private.website_paired_page_drafts d join private.website_publication_targets t on t.id=target
  where d.page_id=any(page_ids) and d.path=page_path and d.post_id>0
    and private.sphere_same_wordpress_binding(d.publication_target,t.id)
 ), checked as (
  select d.*,exists(select from private.hybrid_wordpress_draft_targets h
     join private.hybrid_wordpress_grants g on g.draft_target_id=h.id and g.revoked_at is null and g.expires_at>now()
     join public.projects p on p.id=d.project_id and p.organization_id=d.organization_id and p.owner_id=d.owner_id
     where h.id=d.draft_target and h.revoked_at is null and h.site_id=d.site_id and h.base_url=d.base_url
       and (h.organization_id,h.project_id,h.user_id,h.card_kind,h.card_id) =
           (d.organization_id,d.project_id,d.owner_id,'engagement_work_item',d.card_id)
       and (g.organization_id,g.project_id,g.user_id,g.client_id,g.card_kind,g.card_id) =
           (h.organization_id,h.project_id,h.user_id,h.client_id,h.card_kind,h.card_id)) as retained
  from candidates d
 )
 select case when count(*)=1 then (jsonb_agg(jsonb_build_object('post',post_id,'draft',draft_target,'path',path))
     filter (where publication_target=target or retained))->0 end from checked
$$;

-- Anka records a complete WordPress inventory with each successful publication
-- and rollback. An outstanding site command is ambiguous until reconciled.
create function private.sphere_verified_wordpress_page(target uuid,page_id uuid,page_path text)
returns boolean language sql stable set search_path='' as $$
 with commands as (
  select c.id,c.request_id,c.created_at,v.kind,v.snapshot,x.outcome,x.receipt,x.remote_state,t.site_id,t.base_url
  from private.website_publication_targets cur
  join private.website_publication_targets t on t.organization_id=cur.organization_id and t.project_id=cur.project_id
    and t.connection_id=cur.connection_id and t.version_number<=cur.version_number
  join private.website_publication_reviews v on v.target_id=t.id
  join private.website_publication_commands c on c.review_id=v.id
  left join private.website_publication_results x on x.command_id=c.id
  where cur.id=target and private.sphere_same_wordpress_binding(t.id,cur.id)
 ), successful as (
  select * from commands where outcome='succeeded'
 ), latest as (
  select * from successful order by created_at desc,id desc limit 1
 )
 select not exists(select from commands where outcome is null)
 and exists(select from successful s
    where s.kind='publication' and s.snapshot->'pages' @> jsonb_build_array(jsonb_build_object('page_id',page_id,'path',page_path))
      and s.receipt->>'command_id'=s.id::text and s.receipt->>'backup_snapshot_sha256' ~ '^[a-f0-9]{64}$'
      and s.remote_state#>'{inventory,posts}' @> jsonb_build_array(jsonb_build_object(
        'managed_page_id',page_id,'path',page_path,'post_type','page','post_status','publish')))
 and exists(select from latest s where s.remote_state#>>'{inventory,origin}'=s.base_url
      and s.remote_state#>>'{inventory,site_id}'=s.site_id::text
      and s.remote_state#>>'{inventory,head}'=s.request_id::text and s.remote_state#>'{inventory,complete}'='true'::jsonb
      and s.remote_state#>'{inventory,posts}' @> jsonb_build_array(jsonb_build_object(
        'managed_page_id',page_id,'path',page_path,'post_type','page','post_status','publish')))
$$;
revoke all on function private.sphere_same_wordpress_binding(uuid,uuid),
 private.sphere_saved_wordpress_draft(uuid,uuid[],text),private.sphere_verified_wordpress_page(uuid,uuid,text)
 from public,anon,authenticated,anka_design_only,service_role;

do $migration$
declare fn text:=pg_get_functiondef('private.sphere_release_context(uuid,text,uuid)'::regprocedure);
 old_hold text:=$old$hold:=coalesce(c='f32b29d5-702d-48c2-8d9e-13c047fd2f2b' or page->>'sourceId'='f32b29d5-702d-48c2-8d9e-13c047fd2f2b'
     or (p='90d76f02-69a6-47e2-b77e-7bac5adf6f2c' and page->>'path'='/'),false);$old$;
 old_draft text:=$old$select jsonb_build_object('post',d.post_id,'draft',d.draft_target,'path',d.path) into paired
     from private.website_paired_page_drafts d where d.publication_target=target and d.page_id in (c,(page->>'sourceId')::uuid)
       and d.post_id>0 order by d.post_id desc limit 1;$old$;
begin
 if strpos(fn,old_hold)=0 or strpos(fn,old_draft)=0 then raise exception 'Unexpected Work release context';end if;
 fn:=replace(fn,old_hold,'');
 fn:=replace(fn,old_draft,$new$
   paired:=private.sphere_saved_wordpress_draft(target,array[c,(page->>'sourceId')::uuid],page->>'path');
   if c='f32b29d5-702d-48c2-8d9e-13c047fd2f2b' or page->>'sourceId'='f32b29d5-702d-48c2-8d9e-13c047fd2f2b'
     or (p='90d76f02-69a6-47e2-b77e-7bac5adf6f2c' and page->>'path'='/') then
     hold:=p is distinct from '90d76f02-69a6-47e2-b77e-7bac5adf6f2c' or base is distinct from 'https://homesentra.com' or not
       private.sphere_verified_wordpress_page(target,'025e9b5e-6338-4053-a24c-1fd1e0cce00b','/about');
   end if;$new$);
 execute fn;
end;$migration$;
commit;

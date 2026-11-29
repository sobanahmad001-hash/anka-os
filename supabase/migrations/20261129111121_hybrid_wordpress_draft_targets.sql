begin;
-- A separately inspected draft receiver is not an anka-stage publication target.
-- Only an administrator may install the exact inspected identity and grant.
-- No credentials or OAuth consent are stored or created by this migration.
create table private.hybrid_wordpress_draft_targets (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 project_id uuid not null references public.projects(id),
 user_id uuid not null references auth.users(id), client_id uuid not null,
 card_kind text not null check(card_kind in ('project_task','engagement_work_item')),
 card_id uuid not null, site_id uuid not null,
 base_url text not null check(base_url ~ '^https://[a-z0-9][a-z0-9.-]*[a-z0-9]$'),
 identity jsonb not null,
 verified_by uuid not null references auth.users(id),
 verified_at timestamptz not null default clock_timestamp(), revoked_at timestamptz,
 check(identity = jsonb_build_object('protocol','anka-drafts-v1',
  'scope',jsonb_build_object('organization_id',organization_id,'project_id',project_id,'card_kind',card_kind,'card_id',card_id),
  'origin',base_url,'site_id',site_id,'draft_only',true,'can_publish',false,'can_edit_pages',false))
);
alter table private.hybrid_wordpress_draft_targets enable row level security;
create index hybrid_draft_targets_org on private.hybrid_wordpress_draft_targets(organization_id);
create index hybrid_draft_targets_project on private.hybrid_wordpress_draft_targets(project_id);
create index hybrid_draft_targets_user on private.hybrid_wordpress_draft_targets(user_id);
create index hybrid_draft_targets_verifier on private.hybrid_wordpress_draft_targets(verified_by);
revoke all on private.hybrid_wordpress_draft_targets from public,anon,authenticated,service_role,hybrid_mcp;
alter table private.hybrid_wordpress_grants alter column target_id drop not null;
alter table private.hybrid_wordpress_grants add column draft_target_id uuid references private.hybrid_wordpress_draft_targets(id);
alter table private.hybrid_wordpress_grants add constraint hybrid_wordpress_one_target check(num_nonnulls(target_id,draft_target_id)=1);
create index hybrid_wordpress_grants_draft_target on private.hybrid_wordpress_grants(draft_target_id) where draft_target_id is not null;

create or replace function public.hybrid_wordpress_draft_scope(p_org uuid,p_project uuid,p_card_kind text,p_card uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target private.website_staging_targets; draft private.hybrid_wordpress_draft_targets; grant_row private.hybrid_wordpress_grants;
begin
 perform private.require_hybrid_oauth_grant(p_org,p_project,true);
 perform private.work_asset_card(p_org,p_project,p_card_kind,p_card,true);
 select * into strict grant_row from private.hybrid_wordpress_grants g
 where g.user_id=auth.uid() and g.client_id::text=auth.jwt()->>'client_id'
 and g.organization_id=p_org and g.project_id=p_project and g.card_kind=p_card_kind and g.card_id=p_card
 and g.revoked_at is null and g.expires_at>now() for share;
 if grant_row.draft_target_id is not null then
  select d.* into strict draft from private.hybrid_wordpress_draft_targets d
  join public.projects p on p.id=d.project_id and p.organization_id=d.organization_id
  where d.id=grant_row.draft_target_id and d.user_id=grant_row.user_id and d.client_id=grant_row.client_id
  and d.organization_id=p_org and d.project_id=p_project and d.card_kind=p_card_kind and d.card_id=p_card
  and d.revoked_at is null and p.archived_at is null
  and d.verified_at<=now() and grant_row.expires_at<=d.verified_at+interval '7 days'
  and exists(select 1 from public.organization_memberships m where m.organization_id=p_org
   and m.user_id=d.verified_by and m.member_kind='team' and m.status='active' and m.role in ('system_owner','operations_admin'))
  for share of d,p;
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',p_card_kind,'card_id',p_card,
   'target_id',draft.id,'base_url',draft.base_url,'site_id',draft.site_id,'draft_only',true);
 end if;
 -- Preserve existing verified staging connection and engagement checks.
 select t.* into strict target from private.website_staging_targets t
 join public.integration_connections c on c.id=t.connection_id and c.organization_id=t.organization_id
 join public.engagements e on e.id=t.engagement_id and e.project_id=t.project_id and e.organization_id=t.organization_id
 where t.id=grant_row.target_id and t.project_id=p_project and t.organization_id=p_org
 and c.provider='wordpress' and c.status='verified' and c.archived_at is null
 and c.updated_at=t.connection_revision and rtrim(c.base_url,'/')=t.base_url and e.status in ('active','planning')
 for share of t,c,e;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',p_card_kind,'card_id',p_card,
  'target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'draft_only',true);
exception when no_data_found then raise insufficient_privilege;
end;$$;
revoke all on function public.hybrid_wordpress_draft_scope(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.hybrid_wordpress_draft_scope(uuid,uuid,text,uuid) to hybrid_mcp;
notify pgrst,'reload schema';
commit;

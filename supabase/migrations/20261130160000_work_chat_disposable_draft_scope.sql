begin;
set local lock_timeout='5s';
-- Separate browser authorization. An OAuth grant is never reused or widened.
-- Installation/verification belongs to the administrative disposable fixture
-- workflow; clients cannot insert targets or nominate arbitrary receiver URLs.
create table private.work_chat_disposable_targets (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 project_id uuid not null,
 card_kind text not null check(card_kind in ('project_task','engagement_work_item')),
 card_id uuid not null,
 user_id uuid not null references auth.users(id),
 site_id uuid not null,
 base_url text not null check(base_url ~ '^https://[a-z0-9][a-z0-9.-]*[a-z0-9]$'),
 verified_by uuid not null references auth.users(id),
 verified_at timestamptz not null default now(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 check(expires_at>verified_at and expires_at<=verified_at+interval '7 days'),
 foreign key(project_id,organization_id) references public.projects(id,organization_id),
 unique(organization_id,project_id,card_kind,card_id,user_id)
);
alter table private.work_chat_disposable_targets enable row level security;
revoke all on private.work_chat_disposable_targets from public,anon,authenticated,service_role,hybrid_mcp;
create index work_chat_disposable_user on private.work_chat_disposable_targets(user_id);
create index work_chat_disposable_verifier on private.work_chat_disposable_targets(verified_by);

create function public.work_chat_wordpress_draft_scope(p_org uuid,p_project uuid,p_card_kind text,p_card uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target private.work_chat_disposable_targets;
begin
 if auth.role() is distinct from 'authenticated' or auth.uid() is null or auth.jwt()->>'client_id' is not null then
  raise insufficient_privilege; end if;
 perform private.work_asset_card(p_org,p_project,p_card_kind,p_card,true);
 select t.* into strict target from private.work_chat_disposable_targets t
 join public.projects p on p.id=t.project_id and p.organization_id=t.organization_id and p.archived_at is null
 where t.organization_id=p_org and t.project_id=p_project and t.card_kind=p_card_kind and t.card_id=p_card
  and t.user_id=auth.uid() and t.revoked_at is null and t.verified_at<=now() and t.expires_at>now()
  and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=t.verified_by
   and m.status='active' and m.member_kind='team' and m.role in ('system_owner','operations_admin'))
 for share of t,p;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'card_kind',p_card_kind,'card_id',p_card,
  'target_id',target.id,'base_url',target.base_url,'site_id',target.site_id,'draft_only',true,'target_environment','disposable');
exception when no_data_found then raise insufficient_privilege;
end; $$;
revoke all on function public.work_chat_wordpress_draft_scope(uuid,uuid,text,uuid) from public,anon,authenticated,service_role,hybrid_mcp;
grant execute on function public.work_chat_wordpress_draft_scope(uuid,uuid,text,uuid) to authenticated;
commit;

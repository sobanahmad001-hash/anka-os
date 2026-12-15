-- Minimal counterparts to 20261214181500 for the assigned-card rollback fixture.
create table private.marketing_destination_deliveries (
  id uuid primary key, organization_id uuid not null, project_id uuid not null, engagement_id uuid not null,
  record_kind text not null, record_id uuid not null, destination text not null, mode text not null, caption text not null,
  creative_link_id uuid, facebook_page_id text, due_at timestamptz not null, timezone text not null,
  state text not null default 'planned',revision integer not null default 1, attempt_id uuid, remote_id text, result_url text,
  approved_by uuid not null, delivered_at timestamptz, updated_at timestamptz not null default now()
);
create unique index marketing_destination_account on private.marketing_destination_deliveries
  (organization_id,project_id,record_kind,record_id,lower(destination));
create table private.marketing_facebook_publish_accounts (
  organization_id uuid, project_id uuid primary key, page_id text, page_name text, ciphertext text, iv text
);
create function private.marketing_delivery_slot(p_org uuid,p_project uuid,p_kind text,p_card uuid)
returns table(day date,zone text,can_publish boolean) language sql stable set search_path='' as $$
  select due_date,'UTC'::text,true from public.tasks where organization_id=p_org and project_id=p_project and id=p_card and archived_at is null
$$;

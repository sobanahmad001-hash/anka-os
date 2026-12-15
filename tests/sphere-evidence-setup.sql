-- Disposable team fixture only. No provider calls or credentials.
alter table public.integration_connections add column if not exists updated_at timestamptz default now();
create table if not exists private.website_publication_targets(id uuid primary key,organization_id uuid,project_id uuid,engagement_id uuid,connection_id uuid,connection_revision timestamptz,base_url text,version_number integer,created_at timestamptz default now());
create table if not exists private.website_publication_reviews(id uuid primary key,target_id uuid,kind text,source_selection jsonb,snapshot jsonb,created_by uuid,created_at timestamptz default now());
create table if not exists private.website_publication_commands(id uuid primary key,review_id uuid,created_by uuid,created_at timestamptz default clock_timestamp());
create table if not exists private.website_publication_results(command_id uuid,outcome text,receipt jsonb);
create table if not exists private.website_paired_page_drafts(draft_target uuid,publication_target uuid,page_id uuid,post_id bigint,path text);
create table if not exists private.website_design_publication_sources(id uuid,organization_id uuid,project_id uuid,page_id uuid,target_id uuid,created_at timestamptz default now(),proof jsonb);
create table if not exists private.website_design_publication_qa(id uuid,source_id uuid,created_at timestamptz default now());
create table if not exists private.website_design_publication_approvals(id uuid,qa_id uuid,created_at timestamptz default now());
create table if not exists private.website_staging_runs(id uuid,organization_id uuid,project_id uuid,engagement_id uuid,page_id uuid,review_sha256 text,created_at timestamptz default now());
create table if not exists private.website_qa_acceptances(id uuid,project_id uuid,run_id uuid,artifact_version_id uuid,created_at timestamptz default now());
create table if not exists public.artifact_approvals(id uuid,organization_id uuid,artifact_version_id uuid,decision text,approved_at timestamptz);
create table if not exists private.page_seo_versions(id uuid primary key,organization_id uuid,project_id uuid,page_id uuid,page_url text,version int,fields jsonb,created_by uuid);

-- Disposable representative reporting and CRM tables only.
create table public.project_reporting_bindings(id uuid,organization_id uuid, project_id uuid,connection_id uuid,engagement_id uuid,brand_id uuid,resource_kind text,resource_key text,department_id text);
create table public.project_reporting_binding_revisions(id uuid,organization_id uuid,project_id uuid,binding_id uuid,state text,revision_number int,context_checksum text);
create table public.project_reporting_observations(id uuid,organization_id uuid,project_id uuid,binding_id uuid,binding_revision_number int,context_checksum text,source_acceptance text,
 metric_key text,metric_label text,metric_value numeric,unit text,period_start date,period_end date,dimensions jsonb,dimensions_sha256 text,last_success_at timestamptz,retrieved_at timestamptz,
 fresh_until timestamptz,completeness text,value_state text,placement_revision_id uuid,page_revision_id uuid);
create table public.project_reporting_sync_events(id uuid,organization_id uuid,project_id uuid,binding_id uuid,binding_revision_number int,context_checksum text,state text,occurred_at timestamptz,next_retry_at timestamptz);
create table private.reporting_refresh_jobs(id uuid,organization_id uuid,project_id uuid,binding_id uuid,state text,updated_at timestamptz,next_attempt_at timestamptz,lease_expires_at timestamptz);
create table public.project_campaign_placement_revisions(id uuid,organization_id uuid,project_id uuid,project_task_id uuid,engagement_work_item_id uuid);
create table public.project_website_page_revisions(id uuid,organization_id uuid,project_id uuid,page_id uuid);
create table public.time_logs(project_id uuid,started_at timestamptz,ended_at timestamptz,duration_minutes int);
create table public.sales_records(id uuid,organization_id uuid,kind text,visibility text,archived bool,created_at timestamptz,details jsonb);
create table public.sales_activities(record_id uuid,kind text,occurred_at timestamptz);
alter table private.marketing_activity_details add column if not exists campaign_id uuid;
create function private.project_reporting_context(uuid,uuid,uuid,text,uuid,text,text) returns jsonb language sql as $$
 select jsonb_build_object('selected_resource_matches',true,'engagement_active',true,'connection_status','verified',
   'connection_archived',false,'credential_state','available','context_checksum','ok','brand_id',md5('brand')::uuid)
$$;

-- Disposable test stores. The provider and real customer data are never accessed.
create schema sales_private;
create table sales_private.reach_campaigns(id uuid primary key,org_id uuid,project_id uuid,revision int,title text,sender text,subject text,body text,audience uuid[],
 approved_revision int,approved_by uuid,state text,due_at timestamptz,zone text,attempt uuid,started_at timestamptz,provider_id text,reason text,created_by uuid,updated_at timestamptz);
create table sales_private.reach_dispatches(attempt uuid,campaign_id uuid,org_id uuid,revision int,addresses text[],instant timestamptz,provider_id text,state text);
create function sales_private.reach_eligible(uuid,uuid[]) returns text[] language sql as $$select array['consent@example.test']$$;
create table private.design_media_generation_jobs(id uuid,actor_id uuid,organization_id uuid,operation_key uuid,quote_id uuid,created_at timestamptz,status text,provider_receipt jsonb);
create table private.project_designer_selections(actor_id uuid,project_id uuid,operation_key uuid,quote_id uuid,accepted_at timestamptz);

-- Run in a fresh disposable database with psql -f tests/project-designer-media.sql.
-- The fixture has no provider client. A synthetic ready job stands in for delivery.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role anka_design_only;
create role service_role;
create schema private;
create schema auth;

create table auth.users (
  id uuid primary key, raw_app_meta_data jsonb, banned_until timestamptz, deleted_at timestamptz
);
create table public.organizations (id uuid primary key, status text);
create table public.projects (
  id uuid primary key, organization_id uuid, name text, status text, archived_at timestamptz
);
create table public.organization_memberships (
  organization_id uuid, user_id uuid, member_kind text, role text, department_id text, status text
);
create table private.project_design_queue_members (
  project_id uuid references public.projects, user_id uuid references auth.users,
  primary key (user_id, project_id)
);
create table public.department_chat_conversations (
  id uuid primary key default gen_random_uuid(), organization_id uuid, owner_id uuid,
  context_kind text, department_id text, title text, state text default 'active',
  project_id uuid, engagement_id uuid,
  unique (id, organization_id, owner_id)
);
create table public.integration_connections (
  id uuid primary key, organization_id uuid, provider text, status text, archived_at timestamptz, secret_name text
);
create table public.integration_connection_departments(connection_id uuid, organization_id uuid);
create table public.integration_connection_engagements(connection_id uuid, organization_id uuid);
create table private.design_media_rates (
  id uuid primary key default gen_random_uuid(), organization_id uuid, provider text, model_id text,
  settings jsonb, unit_max_charge_microusd bigint, verified_at timestamptz, valid_until timestamptz,
  price_basis text, created_at timestamptz default now()
);
create table private.design_media_test_budgets (
  organization_id uuid primary key, state text, verified_at timestamptz, verified_until timestamptz,
  limit_microusd bigint, consumed_microusd bigint, overage_microusd bigint, configurations jsonb,
  estimated_valid_until timestamptz, estimated_risk_accepted_at timestamptz
);
create table private.ai_execution_budget_limits (
  organization_id uuid primary key, spend_guard_mode text default 'provider_managed'
);
create table private.ai_execution_budget_reservations (
  organization_id uuid, cycle_month date, status text, id uuid primary key default gen_random_uuid(),
  actor_id uuid, design_media_job_id uuid unique, design_video_job_id uuid, max_cost_microusd bigint
);
create table private.ai_execution_step_budget_reservations (like private.ai_execution_budget_reservations including defaults);
create table private.design_media_test_debits (
  reservation_id uuid primary key, organization_id uuid, job_id uuid unique, actor_id uuid, amount_microusd bigint
);
create table public.design_model_registry (
  organization_id uuid,provider text,model_id text,is_active boolean,supported_output_types text[]
);
-- The older owner-only pilot cannot apply to a project designer.
create function private.moodboard_image_pilot_id(uuid,uuid,jsonb)
returns uuid language sql as $$select null::uuid$$;
create table public.design_creative_briefs (id uuid primary key default gen_random_uuid());
create table public.design_creative_brief_versions (
  id uuid primary key default gen_random_uuid(), creative_brief_id uuid, organization_id uuid, created_by uuid, content jsonb
);
create table private.design_media_quotes (
  id uuid primary key default gen_random_uuid(), organization_id uuid, actor_id uuid, rate_id uuid,
  request jsonb, request_checksum text, price_basis text,
  total_max_charge_microusd bigint, verified_at timestamptz, valid_until timestamptz
);
create table private.design_media_generation_jobs (
  id uuid primary key, organization_id uuid, actor_id uuid, operation_key uuid,
  quote_id uuid, request jsonb, prompt text, status text, output_manifest jsonb,
  created_at timestamptz default now(), unique(organization_id, actor_id, operation_key)
);

-- Simulate only the existing media dependencies. The broker's access, cost,
-- replay and composition logic is the real migration loaded below.
create function public.save_design_creative_brief_version(
  p_organization_id uuid,p_actor_id uuid,p_creative_brief_id uuid,p_visibility text,
  p_engagement_id uuid,p_brand_id uuid,p_engagement_service_id uuid,p_project_task_id uuid,
  p_engagement_work_item_id uuid,p_expected_revision integer,p_operation_key uuid,p_content jsonb,
  p_content_checksum text,p_validation_snapshot jsonb,p_source_version_ids uuid[] default '{}'
) returns jsonb language plpgsql as $$
declare brief uuid; version_id uuid;
begin
  if p_visibility is distinct from 'private' or p_engagement_id is not null or p_brand_id is not null
    or p_engagement_service_id is not null or p_project_task_id is not null or p_engagement_work_item_id is not null
    then raise exception 'Shared brief context'; end if;
  insert into public.design_creative_briefs default values returning id into brief;
  insert into public.design_creative_brief_versions(creative_brief_id,organization_id,created_by,content)
    values(brief,p_organization_id,p_actor_id,p_content) returning id into version_id;
  return jsonb_build_object('brief',jsonb_build_object('id',brief,'revision',1),
    'version',jsonb_build_object('id',version_id));
end $$;
create function public.freeze_design_creative_brief_version(uuid,uuid,uuid,uuid,integer,uuid)
returns jsonb language sql as $$select jsonb_build_object('brief',jsonb_build_object('id',$3,'frozen_version_id',$4))$$;
create function public.prepare_design_media_request(uuid,uuid,jsonb) returns jsonb language sql as $$
  select jsonb_build_object('request',$3||jsonb_build_object('prompt_checksum',repeat('a',64)),
    'creative_brief_id',v.creative_brief_id,'prompt',v.content->>'instructions')
  from public.design_creative_brief_versions v
  where v.id=($3->>'creative_brief_version_id')::uuid and v.organization_id=$1
$$;
create function public.read_design_media_readiness(uuid,uuid,jsonb) returns jsonb language sql as $$
  select jsonb_build_object('configurations',coalesce(jsonb_agg(jsonb_build_object(
    'request',public.prepare_design_media_request($1,$2,$3)->'request','price_basis',price_basis,
    'total_microusd',unit_max_charge_microusd,'valid_until',valid_until)),'[]'))
  from private.design_media_rates where organization_id=$1 and provider=$3->>'provider' and model_id=$3->>'model_id'
    and settings=$3->'settings' and valid_until>clock_timestamp()
$$;
create function public.quote_design_media_request(uuid,uuid,jsonb) returns jsonb language sql as $$
  insert into private.design_media_quotes(organization_id,actor_id,rate_id,request,request_checksum,
    price_basis,total_max_charge_microusd,verified_at,valid_until)
  select $1,$2,id,$3,repeat('b',64),price_basis,unit_max_charge_microusd,verified_at,valid_until
  from private.design_media_rates where organization_id=$1 and provider=$3->>'provider' and model_id=$3->>'model_id'
    and settings=$3->'settings' and valid_until>clock_timestamp()
  returning to_jsonb(design_media_quotes.*)
$$;
create function private.require_design_media_history(uuid,uuid,jsonb) returns void language plpgsql as $$
begin
  if not exists(select from public.department_chat_conversations where organization_id=$1
    and owner_id=$2 and id=($3#>>'{context,id}')::uuid and state='active') then
    raise insufficient_privilege;
  end if;
end $$;
create function private.require_design_media_request_context(uuid,uuid,jsonb)
returns void language sql as $$select private.require_design_media_history($1,$2,$3)$$;

-- Match the owner-private original and signed-upload RPC contracts. The existing
-- 20261016164553 migration owns its transaction, so it cannot be nested here.
create table public.design_private_attachments (
  id uuid primary key, organization_id uuid not null, conversation_id uuid not null, owner_id uuid not null,
  original_name text not null, claimed_mime text not null check(claimed_mime in ('image/png','image/jpeg')),
  declared_bytes integer not null check(declared_bytes between 1 and 5242880),
  expected_sha256 text not null check(expected_sha256 ~ '^[0-9a-f]{64}$'),
  classification text not null, ai_use_allowed boolean not null, status text default 'reserved',
  verified_mime text, extraction_kind text, created_at timestamptz default now(), finalized_at timestamptz,
  foreign key (conversation_id,organization_id,owner_id) references public.department_chat_conversations(id,organization_id,owner_id)
);
create function private.require_design_private_attachment_owner(p_org uuid,p_conversation uuid,p_actor uuid)
returns void language plpgsql as $$
begin
  if not exists(select from public.department_chat_conversations c where c.id=p_conversation
    and c.organization_id=p_org and c.owner_id=p_actor and c.state='active' and c.context_kind='department_private'
    and c.department_id='design' and c.project_id is null and c.engagement_id is null)
    then raise insufficient_privilege; end if;
end $$;
create function public.reserve_design_private_attachment(
  p_org uuid,p_conversation uuid,p_actor uuid,p_id uuid,p_name text,p_mime text,p_bytes integer,
  p_sha text,p_classification text,p_consent boolean
) returns public.design_private_attachments language plpgsql as $$
declare a public.design_private_attachments;
begin
  perform private.require_design_private_attachment_owner(p_org,p_conversation,p_actor);
  insert into public.design_private_attachments(id,organization_id,conversation_id,owner_id,original_name,
    claimed_mime,declared_bytes,expected_sha256,classification,ai_use_allowed)
    values(p_id,p_org,p_conversation,p_actor,p_name,p_mime,p_bytes,p_sha,p_classification,p_consent)
    on conflict(id) do nothing;
  select * into strict a from public.design_private_attachments where id=p_id;
  if (a.organization_id,a.conversation_id,a.owner_id,a.original_name,a.claimed_mime,a.declared_bytes,
      a.expected_sha256,a.classification,a.ai_use_allowed) is distinct from
     (p_org,p_conversation,p_actor,p_name,p_mime,p_bytes,p_sha,p_classification,p_consent)
    then raise unique_violation; end if;
  if a.status='revoked' then raise insufficient_privilege; end if;
  return a;
end $$;
create function public.finalize_design_private_attachment(
  p_org uuid,p_conversation uuid,p_actor uuid,p_id uuid,p_sha text,p_bytes integer,
  p_mime text,p_kind text,p_text text,p_notice text
) returns public.design_private_attachments language plpgsql as $$
declare a public.design_private_attachments;
begin
  perform private.require_design_private_attachment_owner(p_org,p_conversation,p_actor);
  select * into a from public.design_private_attachments where id=p_id and organization_id=p_org
    and conversation_id=p_conversation and owner_id=p_actor for update;
  if not found or a.status='revoked' then raise insufficient_privilege; end if;
  if (a.expected_sha256,a.declared_bytes,a.claimed_mime) is distinct from (p_sha,p_bytes,p_mime)
    or p_kind is distinct from 'reference_only' or p_text is not null then raise check_violation; end if;
  if a.status='ready' then return a; end if;
  update public.design_private_attachments set status='ready',verified_mime=p_mime,
    extraction_kind=p_kind,finalized_at=clock_timestamp() where id=p_id returning * into a;
  return a;
end $$;

\ir ../supabase/migrations/20261215162000_project_designer_media.sql
\ir ../supabase/migrations/20261215183000_project_designer_references.sql
\ir ../supabase/migrations/20261215183100_project_designer_test_guard.sql
\ir ../supabase/migrations/20261215184500_project_designer_budgeted_repeats.sql
create trigger test_original_debit before insert on private.ai_execution_budget_reservations
for each row execute function private.reserve_design_media_test_budget();

insert into public.organizations values (md5('org')::uuid,'active');
insert into public.projects
select md5(n)::uuid,md5('org')::uuid,n,'active',null from unnest(array['Allowed','Queue only']) n;
insert into auth.users
select md5(n)::uuid,'{"workspace_scope":"design"}'::jsonb,null,null
from unnest(array['designer','teammate']) n;
insert into public.organization_memberships
select md5('org')::uuid,id,'team','contributor','design','active' from auth.users;
insert into private.project_design_queue_members
select p.id,u.id from public.projects p cross join auth.users u;
insert into private.project_designer_workshops(project_id,actor_id)
values (md5('Allowed')::uuid,md5('designer')::uuid);
insert into private.ai_execution_budget_limits values(md5('org')::uuid);

do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','anka_design_only'] loop
    if has_function_privilege(r,'public.project_designer_media(uuid,jsonb)','EXECUTE')
      or has_function_privilege(r,'private.project_designer_test_active(uuid,uuid,uuid)','EXECUTE')
      or has_function_privilege(r,'private.project_designer_test_match(uuid,uuid,uuid,uuid,jsonb)','EXECUTE')
      or has_table_privilege(r,'private.project_designer_workshops','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'private.project_designer_test_grants','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'private.project_designer_selections','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'private.project_designer_reels','SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'Workshop privileges leaked to %',r;
    end if;
  end loop;
  if not has_function_privilege('service_role','public.project_designer_media(uuid,jsonb)','EXECUTE') then
    raise exception 'Broker cannot call RPC';
  end if;
end $$;

set local role service_role;
do $$
declare
  actor uuid := md5('designer')::uuid;
  req jsonb := jsonb_build_object('action','list','project_id',md5('Allowed')::uuid);
  result jsonb;
begin
  result := public.project_designer_media(actor,req);
  if result->'enabled' is distinct from 'true'::jsonb
    or result->'jobs' is distinct from '[]'::jsonb
    or result->'reels' is distinct from '[]'::jsonb
    or result->'remaining_microusd' is distinct from '5000000'::jsonb
    or result->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Expected local editing only before verified pricing, got %',result;
  end if;
  if public.project_designer_media(md5('teammate')::uuid,req)->'enabled' is distinct from 'false'::jsonb
    or public.project_designer_media(actor,req||jsonb_build_object('project_id',md5('Queue only')::uuid))->'enabled'
      is distinct from 'false'::jsonb then
    raise exception 'Queue access must not unlock other projects or other designers';
  end if;
end $$;
reset role;

insert into public.integration_connections values
  (md5('connection')::uuid,md5('org')::uuid,'higgsfield','verified',null,'ANKA_HIGGSFIELD_FIXTURE');
insert into private.design_media_rates(organization_id,provider,model_id,settings,unit_max_charge_microusd,
  verified_at,valid_until,price_basis)
values
  (md5('org')::uuid,'higgsfield','higgsfield-ai/soul/v2/standard',
   '{"resolution":"720p","aspect_ratio":"16:9","enhance_prompt":false}',10000,
   now()-interval '1 minute',now()+interval '1 hour','verified'),
  (md5('org')::uuid,'higgsfield','alibaba/wan-3.0/text-to-video',
   '{"duration":5,"resolution":"720p","aspect_ratio":"9:16","generate_audio":false,"enable_thinking":false}',
   500000,now()-interval '1 minute',now()+interval '1 hour','verified');
do $$
declare
  actor uuid := md5('designer')::uuid;
  req jsonb := jsonb_build_object('action','list','project_id',md5('Allowed')::uuid);
begin
  if public.project_designer_media(actor,req)->'available_kinds' is distinct from '["image","video"]'::jsonb then
    raise exception 'Verified options missing'; end if;
  update private.design_media_rates set price_basis='estimated';
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Unverified pricing accepted'; end if;
  update private.design_media_rates set price_basis='verified',valid_until=now()-interval '1 second';
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Stale pricing accepted'; end if;
  update private.design_media_rates set valid_until=now()+interval '1 hour';
  insert into private.ai_execution_step_budget_reservations
    values(md5('org')::uuid,date '2020-01-01','uncertain');
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Unsettled reservation ignored'; end if;
  begin
    perform public.project_designer_media(actor,req||jsonb_build_object('action','quote',
      'operation_id',md5('blocked')::uuid,'kind','image','aspect','16:9','prompt','Test image'));
    raise exception 'Blocked account could quote a new image';
  exception when object_not_in_prerequisite_state then null; end;
  update private.ai_execution_step_budget_reservations set status='settled';
  begin
    update private.project_designer_workshops set cap_microusd=5000001;
    raise exception 'Pilot above $5 accepted';
  exception when check_violation then null; end;
  update auth.users set banned_until=now()+interval '1 day' where id=actor;
  if public.project_designer_media(actor,req)->'enabled' is distinct from 'false'::jsonb then
    raise exception 'Banned designer accepted'; end if;
  update auth.users set banned_until=null where id=actor;
end $$;

do $$
declare
  actor uuid := md5('designer')::uuid;
  req jsonb := jsonb_build_object('action','list','project_id',md5('Allowed')::uuid);
  image_req jsonb := req||jsonb_build_object('action','quote','operation_id',md5('first')::uuid,
    'kind','image','aspect','16:9','prompt','A sunlit front door');
  video_req jsonb := req||jsonb_build_object('action','quote','operation_id',md5('video')::uuid,
    'kind','video','aspect','9:16','prompt','Open the door');
  generate_req jsonb := image_req||'{"action":"generate","cost_microusd":10000}';
  result jsonb; accepted jsonb;
begin
  result := public.project_designer_media(actor,image_req);
  if result->'cost_microusd' is distinct from '10000'::jsonb
    or public.project_designer_media(actor,image_req) is distinct from result
    or (select count(*) from private.design_media_quotes)<>1 then
    raise exception 'Quote replay changed the selection'; end if;
  begin
    perform public.project_designer_media(actor,generate_req||'{"prompt":"Another prompt"}');
    raise exception 'Substituted prompt accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.project_designer_media(actor,generate_req||'{"cost_microusd":1}');
    raise exception 'Substituted price accepted';
  exception when invalid_parameter_value then null; end;
  -- Simulate two pending confirmations for the same output and a lower combined limit.
  update private.project_designer_workshops set cap_microusd=500000;
  perform public.project_designer_media(actor,video_req);
  perform public.project_designer_media(actor,image_req||jsonb_build_object('operation_id',md5('second')::uuid));
  accepted := public.project_designer_media(actor,generate_req);
  if accepted#>>'{quote,request,context,kind}' is distinct from 'private'
    or accepted#>>'{quote,request,model_id}' is distinct from 'higgsfield-ai/soul/v2/standard'
    or public.project_designer_media(actor,generate_req) is distinct from accepted
    or public.project_designer_media(actor,req)->'remaining_microusd' is distinct from '490000'::jsonb then
    raise exception 'Retry spent a second allowance or changed the private selection'; end if;
  begin
    perform public.project_designer_media(actor,generate_req||jsonb_build_object('operation_id',md5('second')::uuid));
    raise exception 'Extra image accepted';
  exception when unique_violation or insufficient_privilege then null; end;
  begin
    perform public.project_designer_media(actor,video_req||'{"action":"generate","cost_microusd":500000}');
    raise exception 'Second output exceeded aggregate cap';
  exception when object_not_in_prerequisite_state then null; end;
  update private.project_designer_workshops set cap_microusd=5000000;
  result:=public.project_designer_media(actor,video_req||'{"action":"generate","cost_microusd":500000}');
  if result#>>'{quote,request,model_id}' is distinct from 'alibaba/wan-3.0/text-to-video'
    or result#>'{quote,request,settings,duration}' is distinct from '5'::jsonb
    or public.project_designer_media(actor,req)->'remaining_microusd' is distinct from '4490000'::jsonb
    or public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Unexpected video configuration or pilot balance'; end if;
end $$;

-- An unlinked job in the same private context must remain invisible even to its owner.
insert into private.design_media_generation_jobs
  (id,organization_id,actor_id,operation_key,quote_id,request,status,output_manifest)
select md5(n)::uuid,q.organization_id,q.actor_id,
  case when n='linked' then s.operation_key else md5('unlinked')::uuid end,
  q.id,q.request,'ready',jsonb_build_array(jsonb_build_object(
    'id',md5(n)::uuid::text||':0','checksum',repeat('c',64),'mime_type','image/png',
    'byte_length',12000,'path','must-stay-private'))
from private.project_designer_selections s join private.design_media_quotes q on q.id=s.quote_id
cross join unnest(array['linked','unlinked']) n where s.operation_key=md5('first')::uuid;

set local role service_role;
do $$
declare
  actor uuid := md5('designer')::uuid;
  req jsonb := jsonb_build_object('action','list','project_id',md5('Allowed')::uuid);
  original jsonb := req||jsonb_build_object('action','original','job_id',md5('linked')::uuid);
  frame jsonb := jsonb_build_object('job_id',md5('linked')::uuid,'output_id',md5('linked')::uuid::text||':0',
    'checksum',repeat('c',64),'duration_ms',2000,'start_ms',0,'fit','cover','caption','Front door',
    'aspect','9:16','audio','silent');
  reel jsonb := req||jsonb_build_object('action','save_reel','title','Welcome','request_id',md5('reel')::uuid,
    'frames',jsonb_build_array(frame));
  retry jsonb := req||jsonb_build_object('action','generate','operation_id',md5('first')::uuid,
    'kind','image','aspect','16:9','prompt','A sunlit front door','cost_microusd',10000);
  result jsonb;
begin
  result:=public.project_designer_media(actor,req);
  if jsonb_array_length(result->'jobs') is distinct from 1 or result::text like '%must-stay-private%'
    or public.project_designer_media(actor,original)->>'operation_key' is distinct from md5('first')::uuid::text
    or public.project_designer_media(actor,retry)->>'job_id' is distinct from md5('linked')::uuid::text then
    raise exception 'Original lookup, retry or projection failed'; end if;
  begin
    perform public.project_designer_media(actor,original||jsonb_build_object('job_id',md5('unlinked')::uuid));
    raise exception 'Unlinked original exposed';
  exception when insufficient_privilege or no_data_found then null; end;
  begin
    perform public.project_designer_media(md5('teammate')::uuid,original||'{"action":"refresh"}');
    raise exception 'Teammate could refresh a job';
  exception when insufficient_privilege then null; end;
  begin
    perform public.project_designer_media(actor,jsonb_set(reel,'{frames,0,checksum}',to_jsonb(repeat('d',64))));
    raise exception 'Incorrect checksum accepted';
  exception when insufficient_privilege or no_data_found then null; end;
  result:=public.project_designer_media(actor,reel);
  if result->>'id' is distinct from md5('reel')::uuid::text
    or public.project_designer_media(actor,reel) is distinct from result
    or jsonb_array_length(public.project_designer_media(actor,req)->'reels') is distinct from 1 then
    raise exception 'Reel save or retry failed'; end if;
  begin
    perform public.project_designer_media(actor,reel||'{"title":"Changed"}');
    raise exception 'Reel identity reused for a different composition';
  exception when unique_violation then null; end;
end $$;
reset role;

do $$
declare
  actor uuid:=md5('designer')::uuid;
  req jsonb:=jsonb_build_object('action','list','project_id',md5('Allowed')::uuid);
begin
  delete from private.project_design_queue_members where user_id=actor and project_id=md5('Allowed')::uuid;
  if public.project_designer_media(actor,req)->'enabled' is distinct from 'false'::jsonb then
    raise exception 'Queue revocation failed'; end if;
  insert into private.project_design_queue_members values(md5('Allowed')::uuid,actor);
  if public.project_designer_media(actor,req)->'remaining_microusd' is distinct from '4490000'::jsonb then
    raise exception 'Re-granting access reset the pilot'; end if;
  update private.project_designer_workshops set enabled=false;
  if public.project_designer_media(actor,req)->'enabled' is distinct from 'false'::jsonb then
    raise exception 'Workshop revocation failed'; end if;
end $$;

-- Separate test authorization. Both accounts can open Workshop in two more
-- projects. Only the explicitly selected designer/project has a test grant.
insert into public.projects
select md5(n)::uuid,md5('org')::uuid,n,'active',null from unnest(array['Pilot','Control']) n;
insert into private.project_design_queue_members
select p.id,u.id from public.projects p cross join auth.users u where p.name in ('Pilot','Control');
insert into private.project_designer_workshops(project_id,actor_id)
select project_id,user_id from private.project_design_queue_members
where project_id in (md5('Pilot')::uuid,md5('Control')::uuid);
insert into private.ai_execution_budget_reservations values(md5('org')::uuid,date '2020-02-01','reserved');
insert into private.ai_execution_step_budget_reservations values(md5('org')::uuid,date '2020-02-01','uncertain');
insert into private.design_media_test_budgets
  (organization_id,state,estimated_risk_accepted_at,estimated_valid_until,limit_microusd,consumed_microusd,overage_microusd)
values(md5('org')::uuid,'estimated',now()-interval '2 days',now()-interval '1 day',10000000,1641200,0);
insert into private.design_media_rates(organization_id,provider,model_id,settings,unit_max_charge_microusd,
  verified_at,valid_until,price_basis)
values
  (md5('org')::uuid,'higgsfield','higgsfield-ai/soul/v2/image-to-image',
   '{"resolution":"720p","aspect_ratio":"16:9","enhance_prompt":true}',3200,
   now()-interval '1 minute',now()+interval '1 hour','verified'),
  (md5('org')::uuid,'higgsfield','alibaba/wan-3.0/image-to-video',
   '{"duration":5,"resolution":"720p","aspect_ratio":"9:16","generate_audio":false,"enable_thinking":false}',
   375000,now()-interval '1 minute',now()+interval '1 hour','verified');

-- Private references work independently of a paid authorization. No binary
-- enters the RPC, the service finalizes only a verified immutable original.
do $$
declare
  actor uuid:=md5('designer')::uuid;
  rid uuid:=md5('original')::uuid;
  req jsonb:=jsonb_build_object('action','list','project_id',md5('Pilot')::uuid);
  attach jsonb:=req||jsonb_build_object('action','attach','request_id',rid,
    'mime_type','image/png','byte_length',12000,'checksum',repeat('a',64));
  finish jsonb:=attach||jsonb_build_object('action','finish_attach','attachment_id',rid);
  result jsonb;
begin
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Missing test grant ignored'; end if;
  update auth.users set raw_app_meta_data='{}' where id=actor;
  begin
    perform public.project_designer_media(actor,attach);
    raise exception 'Account without Design scope could upload';
  exception when insufficient_privilege then null; end;
  update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=actor;
  result:=public.project_designer_media(actor,attach);
  if public.project_designer_media(actor,attach) is distinct from result
    or not exists(select from public.design_private_attachments a join private.project_designer_workshops w
      on a.conversation_id=w.conversation_id and a.owner_id=w.actor_id
      where a.id=rid and a.owner_id=actor and a.status='reserved' and w.project_id=md5('Pilot')::uuid)
    then raise exception 'Private upload reservation or replay failed'; end if;
  begin
    perform public.project_designer_media(actor,finish||jsonb_build_object('checksum',repeat('b',64)));
    raise exception 'Wrong original checksum was accepted';
  exception when check_violation or insufficient_privilege or invalid_parameter_value or no_data_found then null; end;
  begin
    perform public.project_designer_media(md5('teammate')::uuid,finish);
    raise exception 'Teammate could finalize an upload';
  exception when insufficient_privilege or no_data_found then null; end;
  result:=public.project_designer_media(actor,finish);
  if public.project_designer_media(actor,finish) is distinct from result
    or not exists(select from public.design_private_attachments a where a.id=rid and a.status='ready'
      and a.verified_mime='image/png' and a.expected_sha256=repeat('a',64))
    then raise exception 'Private upload finalization or replay failed'; end if;
end $$;

insert into private.project_designer_test_grants(project_id,actor_id,organization_id)
values(md5('Pilot')::uuid,md5('designer')::uuid,md5('org')::uuid);

do $$
declare
  actor uuid:=md5('designer')::uuid;
  req jsonb:=jsonb_build_object('action','list','project_id',md5('Pilot')::uuid);
  result jsonb;
begin
  result:=public.project_designer_media(actor,req);
  if result->'test_authorized' is distinct from 'true'::jsonb
    or result->'can_generate' is distinct from 'true'::jsonb
    or result->'available_kinds' is distinct from '["image","video"]'::jsonb then
    raise exception 'Granted test unavailable: %',result; end if;
  if public.project_designer_media(md5('teammate')::uuid,req)->'can_generate' is distinct from 'false'::jsonb
    or public.project_designer_media(actor,req||jsonb_build_object('project_id',md5('Control')::uuid))->'can_generate'
      is distinct from 'false'::jsonb then
    raise exception 'Paid authorization leaked to another designer or project'; end if;
  update private.ai_execution_budget_limits set spend_guard_mode='local_monthly_cap';
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'A monthly cap was bypassed'; end if;
  update private.ai_execution_budget_limits set spend_guard_mode='provider_managed';
  begin
    update private.design_media_test_budgets set consumed_microusd=10000000;
    if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
      raise exception 'An exhausted shared allowance was ignored'; end if;
    raise sqlstate 'P9001'; -- Discard the temporary exhausted-budget case.
  exception when sqlstate 'P9001' then null; end;
  begin
    update private.project_designer_test_grants set approved_at=now()-interval '8 days',valid_until=now()-interval '1 day';
    if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
      raise exception 'An expired authorization permitted a new request'; end if;
    raise sqlstate 'P9001';
  exception when sqlstate 'P9001' then null; end;
end $$;

set local role service_role;
do $$
declare
  actor uuid:=md5('designer')::uuid;
  req jsonb:=jsonb_build_object('action','list','project_id',md5('Pilot')::uuid);
  ref jsonb:=jsonb_build_object('id',md5('original')::uuid,'checksum',repeat('a',64),'consent',true);
  image_req jsonb:=req||jsonb_build_object('action','quote','operation_id',md5('image-ref')::uuid,
    'kind','image','aspect','16:9','prompt','Edit the reference','reference',ref);
  video_req jsonb:=req||jsonb_build_object('action','quote','operation_id',md5('video-ref')::uuid,
    'kind','video','aspect','9:16','prompt','Animate the reference','reference',ref);
  gen jsonb:=image_req||'{"action":"generate","cost_microusd":3200}';
  result jsonb; expected jsonb;
begin
  begin
    perform public.project_designer_media(actor,jsonb_set(image_req,'{reference,consent}','false'));
    raise exception 'Missing transfer consent ignored';
  exception when insufficient_privilege or invalid_parameter_value then null; end;
  begin
    perform public.project_designer_media(actor,jsonb_set(image_req,'{reference,checksum}',to_jsonb(repeat('b',64))));
    raise exception 'Changed image could be quoted';
  exception when insufficient_privilege or no_data_found or invalid_parameter_value then null; end;
  result:=public.project_designer_media(actor,image_req);
  if result->'cost_microusd' is distinct from '3200'::jsonb
    or result->'test_authorized' is distinct from 'true'::jsonb
    or public.project_designer_media(actor,image_req) is distinct from result then
    raise exception 'Guided image price or replay invalid'; end if;
  begin
    perform public.project_designer_media(actor,gen-'reference');
    raise exception 'Original reference was stripped from a confirmed selection';
  exception when insufficient_privilege or invalid_parameter_value then null; end;
  begin
    perform public.project_designer_media(actor,jsonb_set(gen,'{reference,checksum}',to_jsonb(repeat('b',64))));
    raise exception 'Changed image was accepted at confirmation';
  exception when insufficient_privilege or no_data_found or invalid_parameter_value then null; end;
  result:=public.project_designer_media(actor,gen||'{"action":"check_generate"}');
  if result->'test_authorized' is distinct from 'true'::jsonb
    or public.project_designer_media(actor,gen||'{"action":"check_generate"}') is distinct from result
    or public.project_designer_media(actor,req)->'remaining_microusd' is distinct from '5000000'::jsonb
    or public.project_designer_media(actor,req)->'available_kinds' is distinct from '["image","video"]'::jsonb then
    raise exception 'Preflight changed the selection or consumed a pilot attempt'; end if;
  result:=public.project_designer_media(actor,gen);
  expected:=jsonb_build_array(jsonb_build_object('kind','private_attachment','id',ref->'id','checksum',ref->'checksum',
    'provider_consent',jsonb_build_object('provider','higgsfield','source_id',ref->'id',
      'checksum',ref->'checksum','allow_transfer',true)));
  if result#>>'{quote,request,model_id}' is distinct from 'higgsfield-ai/soul/v2/image-to-image'
    or result->'test_authorized' is distinct from 'true'::jsonb
    or result#>'{quote,request,input_versions}' is distinct from expected
    or result#>'{quote,request,settings,enhance_prompt}' is distinct from 'true'::jsonb
    or public.project_designer_media(actor,gen) is distinct from result then
    raise exception 'Reference, consent or operation identity changed'; end if;
  if public.project_designer_media(actor,video_req)->'cost_microusd' is distinct from '375000'::jsonb then
    raise exception 'Guided video price invalid'; end if;
  result:=public.project_designer_media(actor,video_req||'{"action":"generate","cost_microusd":375000}');
  if result#>>'{quote,request,model_id}' is distinct from 'alibaba/wan-3.0/image-to-video'
    or result#>'{quote,request,input_versions}' is distinct from expected
    or result#>'{quote,request,settings,duration}' is distinct from '5'::jsonb
    or public.project_designer_media(actor,req)->'remaining_microusd' is distinct from '4621800'::jsonb
    or public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Guided video or lifetime pilot limit incorrect'; end if;
  begin
    perform public.project_designer_media(actor,image_req||jsonb_build_object('operation_id',md5('extra')::uuid));
    raise exception 'Second image became available';
  exception when object_not_in_prerequisite_state then null; end;
end $$;
reset role;

-- Exercise the production match, connection and reservation guards. The
-- provider is never called. Each synthetic job is tied to the accepted quote.
do $$
declare
  org uuid:=md5('org')::uuid; actor uuid:=md5('designer')::uuid; other uuid:=md5('teammate')::uuid;
  proj uuid:=md5('Pilot')::uuid; sel record; job uuid;
begin
  for sel in
    select s.operation_key,s.kind,s.quote_id,s.ceiling,q.request
    from private.project_designer_selections s join private.design_media_quotes q on q.id=s.quote_id
    where s.project_id=proj and s.actor_id=actor and s.accepted_at is not null order by s.kind
  loop
    if private.project_designer_test_match(org,actor,sel.operation_key,sel.quote_id,sel.request) is not true
      or private.project_designer_test_match(org,other,sel.operation_key,sel.quote_id,sel.request) is not false
      or private.project_designer_test_match(org,actor,gen_random_uuid(),sel.quote_id,sel.request) is not false
      or private.project_designer_test_match(org,actor,sel.operation_key,gen_random_uuid(),sel.request) is not false
      or private.project_designer_test_match(org,actor,sel.operation_key,sel.quote_id,
         sel.request||'{"output_count":2}') is not false then
      raise exception 'Incorrect private test match for %',sel.kind; end if;
    perform private.require_design_media_connection(org,actor,sel.request);
    begin
      perform private.require_design_media_connection(org,actor,
        jsonb_set(sel.request,'{input_versions,0,provider_consent,allow_transfer}','false'));
      raise exception 'Provider transfer permitted without a consent receipt';
    exception when insufficient_privilege then null; end;
    job:=gen_random_uuid();
    insert into private.design_media_generation_jobs(id,organization_id,actor_id,operation_key,quote_id,request,status)
      values(job,org,actor,sel.operation_key,sel.quote_id,sel.request,'claimed');
    begin
      insert into private.ai_execution_budget_reservations
        (organization_id,actor_id,design_media_job_id,status,max_cost_microusd)
        values(org,other,job,'reserved',sel.ceiling);
      raise exception 'Unapproved actor could use a granted quote';
    exception when insufficient_privilege then null; end;
    update private.project_designer_test_grants set enabled=false where actor_id=actor and project_id=proj;
    if private.project_designer_test_match(org,actor,sel.operation_key,sel.quote_id,sel.request) is not false then
      raise exception 'Revoked authorization matched a new reservation'; end if;
    begin
      insert into private.ai_execution_budget_reservations
        (organization_id,actor_id,design_media_job_id,status,max_cost_microusd)
        values(org,actor,job,'reserved',sel.ceiling);
      raise exception 'An expired legacy window was accepted after revocation';
    exception when insufficient_privilege then null; end;
    update private.project_designer_test_grants set enabled=true where actor_id=actor and project_id=proj;
    begin
      update private.design_media_test_budgets set overage_microusd=limit_microusd-consumed_microusd-1;
      insert into private.ai_execution_budget_reservations
        (organization_id,actor_id,design_media_job_id,status,max_cost_microusd)
        values(org,actor,job,'reserved',sel.ceiling);
      raise exception 'Shared hard stop ignored before reservation';
    exception when numeric_value_out_of_range then null; end;
    insert into private.ai_execution_budget_reservations
      (organization_id,actor_id,cycle_month,design_media_job_id,status,max_cost_microusd)
      values(org,actor,date_trunc('month',now())::date,job,'reserved',sel.ceiling);
  end loop;
  if (select count(*) from private.design_media_test_debits where actor_id=actor)<>2
    or (select sum(amount_microusd) from private.design_media_test_debits) is distinct from 378200
    or (select consumed_microusd from private.design_media_test_budgets where organization_id=org)
      is distinct from 2019400 then
    raise exception 'Expected one exact image and one exact video debit'; end if;
  if (select count(*) from private.ai_execution_budget_reservations
      where cycle_month=date '2020-02-01' and status='reserved')<>1
    or (select count(*) from private.ai_execution_step_budget_reservations
      where cycle_month=date '2020-02-01' and status='uncertain')<>1 then
    raise exception 'Historic holds were rewritten'; end if;
end $$;

-- Only the explicitly upgraded pair can continue using the same shared balance.
reset role;
do $$
declare
  proj uuid:=md5('Pilot')::uuid; actor uuid:=md5('designer')::uuid;
  req jsonb:=jsonb_build_object('action','list','project_id',proj);
  ref jsonb:=jsonb_build_object('id',md5('original')::uuid,'checksum',repeat('a',64),'consent',true);
  sel jsonb; result jsonb; current_balance bigint:=5000000-378200; cost bigint;
begin
  if public.project_designer_media(actor,req)->>'budgeted_repeats' is distinct from 'false' then
    raise exception 'Repeated use was granted by default'; end if;
  update private.project_designer_test_grants set allow_repeats=true where project_id=proj and actor_id=actor;
  result:=public.project_designer_media(actor,req);
  if result->>'budgeted_repeats' is distinct from 'true' or result->'available_kinds'<>'["image","video"]'::jsonb then
    raise exception 'Repeat grant unavailable'; end if;
  for i in 1..15 loop
    sel:=req||jsonb_build_object('action','quote','operation_id',gen_random_uuid(),
      'kind',case when i=1 then 'video' else 'image' end,
      'aspect',case when i=1 then '9:16' else '16:9' end,'prompt','Create another draft','reference',ref);
    result:=public.project_designer_media(actor,sel);
    cost:=(result->>'cost_microusd')::bigint;
    if cost is distinct from (case when i=1 then 375000 else 3200 end) then raise exception 'Wrong rate';end if;
    sel:=sel||jsonb_build_object('action','generate','cost_microusd',cost);
    result:=public.project_designer_media(actor,sel);
    if result->>'budgeted_repeats' is distinct from 'true' then raise exception 'Missing repeat authority'; end if;
    perform public.project_designer_media(actor,sel);
    current_balance:=current_balance-cost;
    if (public.project_designer_media(actor,req)->>'remaining_microusd')::bigint is distinct from current_balance then
       raise exception 'Replay changed cumulative budget'; end if;
  end loop;
  sel:=sel||jsonb_build_object('action','quote','operation_id',gen_random_uuid());
  perform public.project_designer_media(actor,sel);
  update private.project_designer_workshops set cap_microusd=5000000-current_balance+1
     where project_id=proj and actor_id=actor;
  begin
    perform public.project_designer_media(actor,sel||'{"action":"generate"}');
    raise exception 'Accepted an old quote beyond the cap';
  exception when object_not_in_prerequisite_state then null;end;
  update private.project_designer_test_grants set allow_repeats=false where project_id=proj and actor_id=actor;
  update private.project_designer_workshops set cap_microusd=5000000 where project_id=proj and actor_id=actor;
  if public.project_designer_media(actor,req)->'can_generate' is distinct from 'false'::jsonb then
    raise exception 'Revocation failed'; end if;
end $$;

rollback;

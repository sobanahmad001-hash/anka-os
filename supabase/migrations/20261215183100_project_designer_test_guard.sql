-- Only an accepted, immutable selection from this private Workshop may
-- qualify. The ordinary budget API, other actors and earlier charges are unchanged.
create function private.project_designer_test_match(p_org uuid,p_actor uuid,p_operation uuid,p_quote uuid,p_request jsonb)
returns boolean language plpgsql volatile set search_path='' as $$
declare target record; guided boolean;
begin
  if p_request->>'provider' is distinct from 'higgsfield' or p_request#>>'{context,kind}' is distinct from 'private'
    or p_request->'output_count' is distinct from '1'::jsonb then return false; end if;
  select s.project_id,s.kind,s.aspect,s.ceiling,w.cap_microusd into target
    from private.project_designer_selections s
    join private.project_designer_workshops w on w.project_id=s.project_id and w.actor_id=s.actor_id
    join private.design_media_quotes q on q.id=s.quote_id and q.organization_id=p_org and q.actor_id=s.actor_id
    join private.project_designer_test_grants g on g.actor_id=w.actor_id and g.project_id=w.project_id and g.organization_id=p_org
    where s.operation_key=p_operation and s.actor_id=p_actor and s.quote_id=p_quote
      and s.accepted_at is not null and s.created_at>=g.approved_at and s.expires_at>clock_timestamp()
      and q.request=p_request and q.price_basis='verified' and q.total_max_charge_microusd=s.ceiling
      and q.verified_at<=clock_timestamp() and q.valid_until>clock_timestamp()
      and q.valid_until<=q.verified_at+interval '24 hours'
      and q.request->'context'=jsonb_build_object('kind','private','id',w.conversation_id)
      and w.conversation_id is not null for share of s,w,q,g;
  if not found then return false; end if;
  if not private.project_designer_test_active(p_org,p_actor,target.project_id)
    or (select sum(s.ceiling) from private.project_designer_selections s where s.project_id=target.project_id
          and s.actor_id=p_actor and s.accepted_at is not null)>least(target.cap_microusd,5000000)
    then return false; end if;
  guided:=jsonb_array_length(p_request->'input_versions')=1;
  if guided then
    if p_request#>>'{input_versions,0,kind}' is distinct from 'private_attachment' then return false;end if;
  elsif p_request->'input_versions' is distinct from '[]'::jsonb then return false; end if;
  -- For this pilot the full per-file limit is also bounded by the reviewed
  -- standard self-service price. New higher rates require a new review.
  if target.kind='image' then
    return target.ceiling<=3200 and p_request->>'model_id'=case when guided then 'higgsfield-ai/soul/v2/image-to-image'
      else 'higgsfield-ai/soul/v2/standard' end and p_request->'settings'=jsonb_build_object(
        'resolution','720p','enhance_prompt',guided,'aspect_ratio',target.aspect);
  end if;
  return target.kind='video' and target.aspect in ('16:9','9:16') and target.ceiling<=375000
    and p_request->>'model_id'=case when guided then 'alibaba/wan-3.0/image-to-video' else 'alibaba/wan-3.0/text-to-video' end
    and p_request->'settings'=jsonb_build_object('resolution','720p','duration',5,'generate_audio',false,
      'enable_thinking',false,'aspect_ratio',target.aspect);
end; $$;
revoke all on function private.project_designer_test_match(uuid,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,anka_design_only,service_role;



CREATE OR REPLACE FUNCTION private.require_design_media_connection(p_org uuid, p_actor uuid, p_request jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.integration_connections; model public.design_model_registry; input jsonb; matched boolean; project_guided boolean:=false;
begin
 perform private.require_design_media_request_context(p_org,p_actor,p_request);
 select * into c from public.integration_connections where id=(p_request->>'connector_connection_id')::uuid and organization_id=p_org for share;
 if not found or c.provider is distinct from p_request->>'provider' or c.status<>'verified' or c.archived_at is not null or c.secret_name is null then raise exception 'Current verified media connection required' using errcode='42501';end if;
 if c.provider='higgsfield' then
  if c.secret_name !~ '^ANKA_HIGGSFIELD_[A-Z0-9_]+$' or exists(select 1 from public.integration_connection_departments where connection_id=c.id and organization_id=p_org) or exists(select 1 from public.integration_connection_engagements where connection_id=c.id and organization_id=p_org) then raise exception 'Separate organization media connection required' using errcode='42501';end if;
  if p_request->>'model_id' not in ('higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image','bytedance/seedance-2.5/text-to-video','bytedance/seedance-2.5/image-to-video','ideogram/v4.0','recraft/v4.1/text-to-image','xai/grok-imagine-image-2.0','minimax/h3/text-to-video','lightricks/ltx-2.5/image-to-video/fast','kling-video/v3.0/std/text-to-video','alibaba/wan-3.0/text-to-video','kling-video/v3.0/std/image-to-video','alibaba/wan-3.0/image-to-video') then raise exception 'Unsupported media adapter' using errcode='22023';end if;
 elsif c.provider='openai' then
  select * into model from public.design_model_registry where organization_id=p_org and provider='openai' and model_id=p_request->>'model_id' and is_active and 'image'=any(supported_output_types) for share;
  if not found or c.secret_name !~ '^ANKA_OPENAI_[A-Z0-9_]+$' then raise exception 'Active approved still model required' using errcode='42501';end if;
  perform 1 from public.integration_connection_departments where connection_id=c.id and organization_id=p_org and department_id='design' for share;
  if not found then raise exception 'Existing Design connection scope required' using errcode='42501';end if;
  if p_request#>>'{context,kind}'='private' then
   if exists(select 1 from public.integration_connection_engagements where connection_id=c.id and organization_id=p_org) then raise exception 'Private source cannot use engagement connection' using errcode='42501';end if;
  else
   perform 1 from public.integration_connection_engagements where connection_id=c.id and organization_id=p_org and engagement_id=(p_request#>>'{context,id}')::uuid for share;
   if not found then raise exception 'Exact engagement connection required' using errcode='42501';end if;
  end if;
 else raise exception 'Unsupported media provider' using errcode='22023';end if;
 if jsonb_array_length(p_request->'input_versions')>1 then raise exception 'One exact input image is supported' using errcode='22023';end if;
 if p_request->>'model_id'='higgsfield-ai/soul/v2/image-to-image'
    and p_request#>>'{context,kind}'='private' and p_request#>>'{input_versions,0,kind}'='private_attachment' then
   select exists(select from private.project_designer_workshops w
     where w.conversation_id=(p_request#>>'{context,id}')::uuid and w.actor_id=p_actor
       and private.project_designer_test_active(p_org,p_actor,w.project_id)) into project_guided;
 end if;
 if p_request->>'model_id'='higgsfield-ai/soul/v2/image-to-image' and not project_guided and exists(select 1 from jsonb_array_elements(p_request->'input_versions') x where x->>'kind' not in ('design_asset_version','media_output')) then raise exception 'Immutable original image checksum required' using errcode='42501';end if;
 if p_request->>'model_id' in ('ideogram/v4.0','recraft/v4.1/text-to-image','xai/grok-imagine-image-2.0','minimax/h3/text-to-video','lightricks/ltx-2.5/image-to-video/fast','kling-video/v3.0/std/text-to-video','alibaba/wan-3.0/text-to-video','kling-video/v3.0/std/image-to-video','alibaba/wan-3.0/image-to-video') and exists(select 1 from jsonb_array_elements(p_request->'input_versions') x where x->>'kind' not in ('design_asset_version','media_output','private_attachment')) then raise exception 'Exact original checksum required' using errcode='42501';end if;
 for input in select value from jsonb_array_elements(p_request->'input_versions') loop
  if input#>>'{provider_consent,provider}' is distinct from c.provider or input#>>'{provider_consent,source_id}' is distinct from input->>'id' or input#>>'{provider_consent,checksum}' is distinct from input->>'checksum' or input#>>'{provider_consent,allow_transfer}' is distinct from 'true' then raise exception 'Exact selected input/provider consent required' using errcode='42501';end if;
  if input->>'kind'='private_attachment' then
   if (not project_guided and p_request->>'model_id' not in ('bytedance/seedance-2.5/image-to-video','lightricks/ltx-2.5/image-to-video/fast','kling-video/v3.0/std/image-to-video','alibaba/wan-3.0/image-to-video')) or p_request#>>'{context,kind}' is distinct from 'private' then raise exception 'Private upload animation scope required' using errcode='42501';end if;
   perform private.require_design_private_attachment_owner(p_org,(p_request#>>'{context,id}')::uuid,p_actor);
   perform 1 from public.design_private_attachments a where a.id=(input->>'id')::uuid and a.organization_id=p_org and a.conversation_id=(p_request#>>'{context,id}')::uuid and a.owner_id=p_actor and a.status='ready' and a.extraction_kind='reference_only' and a.verified_mime in ('image/png','image/jpeg') and a.expected_sha256=input->>'checksum' and a.declared_bytes between 1 and 5242880 for share;
  elsif input->>'kind'='media_output' then
   perform public.resolve_design_media_input(p_org,p_actor,p_request->'context',input->>'id',input->>'checksum');
  elsif input->>'kind'='private_image_job' and p_request#>>'{context,kind}'='private' then
   perform 1 from public.design_private_experiment_jobs j where j.id=(input->>'id')::uuid and j.organization_id=p_org and j.owner_id=p_actor and j.status='succeeded' and j.storage_path like p_org::text||'/private/'||p_actor::text||'/%' and j.request_checksum=input->>'checksum' for share;
  elsif input->>'kind'='design_asset_version' and p_request#>>'{context,kind}'='engagement' then
   perform 1 from public.design_asset_versions v join public.design_assets a on a.id=v.asset_id and a.organization_id=v.organization_id where v.id=(input->>'id')::uuid and v.organization_id=p_org and a.engagement_id=(p_request#>>'{context,id}')::uuid and a.archived_at is null and v.content_checksum=input->>'checksum' and v.mime_type='image/png' for share of v,a;
  else raise exception 'Input source scope is not transferable' using errcode='42501';end if;
  if not found then raise exception 'Exact original input is unavailable' using errcode='42501';end if;
 end loop;
end;$function$
;

CREATE OR REPLACE FUNCTION public.claim_quoted_design_media_generation(p_org uuid, p_actor uuid, p_operation uuid, p_quote uuid, p_request jsonb, p_prompt text, p_acceptance jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare job private.design_media_generation_jobs;q private.design_media_quotes;budget private.ai_execution_budget_limits;
 cycle date:=date_trunc('month',timezone('UTC',clock_timestamp()))::date;total numeric;unlinked numeric;unknown_count bigint;reservation uuid;
begin
 if p_operation is null or p_prompt is null or length(btrim(p_prompt)) not between 1 and 12000 or encode(sha256(convert_to(p_prompt,'UTF8')),'hex') is distinct from p_request->>'prompt_checksum' then raise exception 'Exact operation and confirmed prompt required' using errcode='22023';end if;
 perform private.require_design_media_connection(p_org,p_actor,p_request);
 perform private.require_design_media_capability(p_request);
 if public.prepare_design_media_request(p_org,p_actor,p_request)->>'prompt' is distinct from p_prompt then raise exception 'Prompt differs from the confirmed brief' using errcode='40001';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||p_actor::text||':'||p_operation::text,0));
 select * into job from private.design_media_generation_jobs where organization_id=p_org and actor_id=p_actor and operation_key=p_operation;
 if found then
  if job.request is distinct from p_request or job.prompt<>p_prompt or job.quote_id<>p_quote then raise exception 'Operation belongs to another media request' using errcode='23505';end if;
  return to_jsonb(job)||jsonb_build_object('must_not_submit',true);
 end if;
 select * into budget from private.ai_execution_budget_limits where organization_id=p_org for update;
 if not found then raise exception 'Organization spend tracking is not configured' using errcode='42501';end if;
 perform public.accept_design_media_quote(p_org,p_actor,p_quote,p_operation,p_request,p_acceptance);
 select * into q from private.design_media_quotes where id=p_quote and organization_id=p_org and actor_id=p_actor;
 if private.moodboard_image_pilot_id(p_org,p_actor,p_request) is null
    and not coalesce(private.project_designer_test_match(p_org,p_actor,p_operation,p_quote,p_request),false)
    and (exists(select 1 from private.ai_execution_budget_reservations where organization_id=p_org and cycle_month<>cycle and status in ('reserved','uncertain')) or exists(select 1 from private.ai_execution_step_budget_reservations where organization_id=p_org and cycle_month<>cycle and status in ('reserved','uncertain')) ) then raise exception 'Prior-cycle unresolved costs require reconciliation' using errcode='55000';end if;
 select coalesce(sum(case when status='settled' then actual_cost_microusd else max_cost_microusd end),0) into total from private.ai_execution_budget_reservations where organization_id=p_org and cycle_month=cycle and status in ('reserved','uncertain','settled');
 select total+coalesce(sum(case when status='settled' then actual_cost_microusd else max_cost_microusd end),0) into total from private.ai_execution_step_budget_reservations where organization_id=p_org and cycle_month=cycle and status in ('reserved','uncertain','settled');
 select count(*) filter(where run.estimated_cost_microusd is null),coalesce(sum(run.estimated_cost_microusd),0) into unknown_count,unlinked from public.ai_runs run where run.organization_id=p_org and run.created_at>=timezone('UTC',cycle::timestamp) and run.created_at<timezone('UTC',cycle::timestamp+interval '1 month') and run.status='completed' and not exists(select 1 from private.ai_execution_budget_reservations r where r.ai_run_id=run.id) and not exists(select 1 from private.ai_execution_step_budget_reservations r where r.ai_run_id=run.id);
 if unknown_count>0 and private.moodboard_image_pilot_id(p_org,p_actor,p_request) is null then raise exception 'Unmeasured AI cost requires reconciliation' using errcode='55000';end if;
 if budget.spend_guard_mode='local_monthly_cap' and total+unlinked+q.total_max_charge_microusd>budget.monthly_limit_microusd then raise exception 'Media would exceed organization monthly cap' using errcode='22003';end if;
 insert into private.design_media_generation_jobs(organization_id,actor_id,operation_key,quote_id,request,prompt) values(p_org,p_actor,p_operation,p_quote,p_request,p_prompt) returning * into job;
 insert into private.ai_execution_budget_reservations(organization_id,actor_id,cycle_month,design_media_job_id,max_cost_microusd,status) values(p_org,p_actor,cycle,job.id,q.total_max_charge_microusd,'reserved') returning id into reservation;
 insert into private.ai_execution_budget_events(reservation_id,organization_id,transition) values(reservation,p_org,'reserved');
 return to_jsonb(job)||jsonb_build_object('must_not_submit',false);
end;$function$
;

CREATE OR REPLACE FUNCTION private.reserve_design_media_test_budget()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare project_test boolean:=false;budget private.design_media_test_budgets;job private.design_media_generation_jobs;q private.design_media_quotes;
begin
 -- Pipeline/chat reservations are outside this explicitly scoped media test.
 if new.design_media_job_id is null and new.design_video_job_id is null then return new;end if;

 if new.design_media_job_id is not null then
  select * into job from private.design_media_generation_jobs where id=new.design_media_job_id and organization_id=new.organization_id;
  if private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request) is not null then
   -- Grant row serializes different operation IDs. Unique grant use consumes the
   -- only attempt even when output/billing later becomes unknown.
   perform 1 from private.moodboard_image_pilot_grants where id=private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request) for update;
   if new.status<>'reserved' or job.status<>'claimed' or new.actor_id<>job.actor_id or new.max_cost_microusd<=0 or new.max_cost_microusd>2000000 or (job.request->>'creative_brief_version_id'='b7a97c49-f3b7-41b5-9094-51423946950e' and new.max_cost_microusd>30000) then raise exception 'Exact one-image pilot reservation required';end if;
   insert into private.moodboard_image_pilot_uses(grant_id,job_id,reservation_id)
    values(private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request),job.id,new.id);
   return new;
  end if;
 end if;
 select * into budget from private.design_media_test_budgets where organization_id=new.organization_id for update;

 if not found then
  if new.design_media_job_id is not null and exists(select 1 from private.design_media_generation_jobs j join private.design_media_quotes estimate_quote on estimate_quote.id=j.quote_id and estimate_quote.organization_id=j.organization_id where j.id=new.design_media_job_id and j.organization_id=new.organization_id and estimate_quote.price_basis='estimated') then
   raise exception 'Estimated mode requires the shared test enrollment' using errcode='42501';
  end if;
  return new;
 end if;
 -- The exact grant supplies its own current validity window. The shared
 -- hard stop, full debit and non-resetting allowance always apply.
 if new.design_media_job_id is not null then
   project_test:=coalesce(private.project_designer_test_match(new.organization_id,new.actor_id,job.operation_key,job.quote_id,job.request),false);
 end if;
 if budget.state='blocked' or (not project_test and ((budget.state='verified' and (budget.verified_at>clock_timestamp() or budget.verified_until<=clock_timestamp())) or (budget.state='estimated' and (budget.estimated_risk_accepted_at>clock_timestamp() or budget.estimated_valid_until<=clock_timestamp())))) then
  raise exception 'Test activation blocked until maximum billing evidence is verified' using errcode='42501';
 end if;
 if new.design_media_job_id is null then raise exception 'Use the verified unified test route' using errcode='42501';end if;
 select * into job from private.design_media_generation_jobs where id=new.design_media_job_id and organization_id=new.organization_id;
 if not found or job.actor_id<>new.actor_id or job.status<>'claimed' or new.status<>'reserved' or new.max_cost_microusd is null or new.max_cost_microusd<=0 then
  raise exception 'Exact original test reservation required' using errcode='42501';
 end if;
 if job.request->>'provider' is distinct from 'higgsfield' or job.request->>'model_id' not in (
  'ideogram/v4.0','higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image','recraft/v4.1/text-to-image','xai/grok-imagine-image-2.0',
  'bytedance/seedance-2.5/text-to-video','bytedance/seedance-2.5/image-to-video','kling-video/v3.0/std/text-to-video','kling-video/v3.0/std/image-to-video',
  'alibaba/wan-3.0/text-to-video','alibaba/wan-3.0/image-to-video','lightricks/ltx-2.5/image-to-video/fast','minimax/h3/text-to-video') then
  raise exception 'Model is outside the approved test lineup' using errcode='42501';
 end if;
 select * into q from private.design_media_quotes where id=job.quote_id and organization_id=new.organization_id;
 if not found or q.price_basis is distinct from (case when project_test then 'verified' else budget.state end) or q.total_max_charge_microusd is distinct from new.max_cost_microusd then raise exception 'Quote basis must match the active test mode' using errcode='42501';end if;
 if not project_test and budget.state='verified' and not exists(select 1 from jsonb_array_elements(budget.configurations) c where c->>'provider'=job.request->>'provider' and c->>'model_id'=job.request->>'model_id'
  and c->'settings'=job.request->'settings' and c->'output_count'=job.request->'output_count'
  and jsonb_typeof(c->'max_charge_microusd')='number' and (c->>'max_charge_microusd')::numeric>=new.max_cost_microusd) then
  raise exception 'Exact test configuration lacks a verified charge bound' using errcode='42501';
 end if;
 -- Counter update and debit share the original claim transaction. No calendar,
 -- settlement, failure, cancellation or unknown outcome releases this allowance.
 if new.max_cost_microusd>budget.limit_microusd-budget.consumed_microusd-budget.overage_microusd then
  raise exception 'Shared one-time USD10 test budget exhausted' using errcode='22003';
 end if;
 update private.design_media_test_budgets set consumed_microusd=consumed_microusd+new.max_cost_microusd where organization_id=new.organization_id;
 insert into private.design_media_test_debits(reservation_id,organization_id,job_id,actor_id,amount_microusd)
 values(new.id,new.organization_id,job.id,new.actor_id,new.max_cost_microusd);
 return new;
end;$function$
;

begin;
set local lock_timeout='5s';

-- Keep the original provider job, conversation link, recovery and workspace output.
alter table private.design_media_generation_jobs alter column quote_id drop not null;
alter table private.design_media_generation_jobs add constraint prepaid_higgsfield_images_only
check(quote_id is not null or (request->>'provider'='higgsfield' and request->>'output_count'='1' and
request->>'model_id' in ('ideogram/v4.0','recraft/v4.1/text-to-image','xai/grok-imagine-image-2.0','higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image')));

create function public.owner_uses_prepaid_design_images(p_org uuid,p_actor uuid,p_context jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
 where m.organization_id=p_org and m.user_id=p_actor and m.status='active' and m.member_kind='team' and o.status='active'
 and (m.role='system_owner' or (p_context->>'kind'='engagement' and exists(
 select from public.engagements e join public.projects p on p.id=e.project_id and p.organization_id=e.organization_id
 where e.id=(p_context->>'id')::uuid and e.organization_id=p_org and p.owner_id=p_actor and p.archived_at is null))));
$$;
revoke all on function public.owner_uses_prepaid_design_images(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.owner_uses_prepaid_design_images(uuid,uuid,jsonb) to service_role;

-- The existing conversation RPC calls this wrapper inside its own transaction.
alter function public.claim_design_media_generation(uuid,uuid,uuid,uuid,jsonb,text,jsonb) rename to claim_quoted_design_media_generation;
revoke all on function public.claim_quoted_design_media_generation(uuid,uuid,uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated,service_role;
create function public.claim_design_media_generation(p_org uuid,p_actor uuid,p_operation uuid,p_quote uuid,p_request jsonb,p_prompt text,p_acceptance jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job private.design_media_generation_jobs; prepared jsonb;
begin
 if p_quote is not null then
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||p_actor::text||':'||p_operation::text,0));
  if exists(select from private.design_media_generation_jobs where organization_id=p_org and actor_id=p_actor and operation_key=p_operation and quote_id is null) then raise exception 'Operation belongs to a prepaid request' using errcode='23505';end if;
  return public.claim_quoted_design_media_generation(p_org,p_actor,p_operation,p_quote,p_request,p_prompt,p_acceptance);
 end if;
 if p_operation is null or p_acceptance is distinct from '{"generate":true,"provider_prepaid":true}'::jsonb
 or not public.owner_uses_prepaid_design_images(p_org,p_actor,p_request->'context')
 or p_request->>'provider' is distinct from 'higgsfield' or p_request->>'output_count' is distinct from '1'
 or coalesce(p_request->>'model_id','') not in ('ideogram/v4.0','recraft/v4.1/text-to-image','xai/grok-imagine-image-2.0','higgsfield-ai/soul/v2/standard','higgsfield-ai/soul/v2/image-to-image')
 then raise exception 'Owner-confirmed single Higgsfield image required' using errcode='42501';end if;
 prepared:=public.prepare_design_media_request(p_org,p_actor,p_request);
 if prepared->'request' is distinct from p_request or prepared->>'prompt' is distinct from p_prompt then raise exception 'Confirmed media brief changed' using errcode='40001';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||p_actor::text||':'||p_operation::text,0));
 select * into job from private.design_media_generation_jobs where organization_id=p_org and actor_id=p_actor and operation_key=p_operation;
 if found then
  if job.request is distinct from p_request or job.prompt is distinct from p_prompt or job.quote_id is not null then raise exception 'Original media operation differs' using errcode='23505';end if;
  return to_jsonb(job)||jsonb_build_object('must_not_submit',true);
 end if;
 insert into private.design_media_generation_jobs(organization_id,actor_id,operation_key,request,prompt)
 values(p_org,p_actor,p_operation,p_request,p_prompt) returning * into job;
 return to_jsonb(job)||jsonb_build_object('must_not_submit',false);
end;$$;
revoke all on function public.claim_design_media_generation(uuid,uuid,uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.claim_design_media_generation(uuid,uuid,uuid,uuid,jsonb,text,jsonb) to service_role;

create function public.reject_prepaid_design_image(p_org uuid,p_actor uuid,p_job uuid,p_claim uuid,p_status integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job private.design_media_generation_jobs;
begin
 if p_status not in (400,401,402,403,404,422,429) or p_status is null then raise exception 'Unconfirmed provider refusal';end if;
 update private.design_media_generation_jobs set status='provider_failed',provider_receipt=jsonb_build_object('kind','prepaid_rejection','http_status',p_status)
 where id=p_job and organization_id=p_org and actor_id=p_actor and claim_id=p_claim and quote_id is null and status='claimed' returning * into strict job;
 return to_jsonb(job);
end;$$;
revoke all on function public.reject_prepaid_design_image(uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.reject_prepaid_design_image(uuid,uuid,uuid,uuid,integer) to service_role;

do $migration$
declare code text:=pg_get_functiondef('private.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text)'::regprocedure);
begin
 if position('c.brand_kind=''mood_board''' in code)=0 then raise exception 'Unexpected image card binding';end if;
 execute replace(code,'c.brand_kind=''mood_board''','c.brand_kind in (''mood_board'',''logo_suite'')');
end;$migration$;
notify pgrst,'reload schema';
commit;

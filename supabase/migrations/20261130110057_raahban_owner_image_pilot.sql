begin;
set local lock_timeout='5s';
-- One explicit owner-approved generation. No historic reservation is rewritten.
create table private.moodboard_image_pilot_grants (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 project_id uuid not null unique references public.projects(id),
 actor_id uuid not null references auth.users(id),
 card_id uuid not null references public.work_items(id),
 brief_version_id uuid not null references public.design_creative_brief_versions(id),
 connection_id uuid not null references public.integration_connections(id),
 expires_at timestamptz not null,
 authorization_evidence text not null check(length(authorization_evidence) between 20 and 1000),
 created_at timestamptz not null default clock_timestamp()
);
create table private.moodboard_image_pilot_uses (
 grant_id uuid primary key references private.moodboard_image_pilot_grants(id),
 job_id uuid not null unique references private.design_media_generation_jobs(id),
 reservation_id uuid not null unique references private.ai_execution_budget_reservations(id) deferrable initially deferred,
 created_at timestamptz not null default clock_timestamp()
);
alter table private.moodboard_image_pilot_grants enable row level security;
alter table private.moodboard_image_pilot_uses enable row level security;
revoke all on private.moodboard_image_pilot_grants,private.moodboard_image_pilot_uses from public,anon,authenticated,service_role;
create function private.preserve_moodboard_pilot() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Pilot authorization and usage are immutable';end;$$;
create trigger preserve_moodboard_pilot_grant before update or delete on private.moodboard_image_pilot_grants for each row execute function private.preserve_moodboard_pilot();
create trigger preserve_moodboard_pilot_use before update or delete on private.moodboard_image_pilot_uses for each row execute function private.preserve_moodboard_pilot();
revoke all on function private.preserve_moodboard_pilot() from public,anon,authenticated,service_role;

create function private.moodboard_image_pilot_id(p_org uuid,p_actor uuid,p_request jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare grant_id uuid;
begin
 if p_request->>'provider' is distinct from 'higgsfield' or p_request->>'model_id' is distinct from 'ideogram/v4.0'
 or p_request->>'output_count' is distinct from '1' or p_request->'input_versions' is distinct from '[]'::jsonb
 or p_request->'settings' is distinct from '{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb then return null;end if;
 select g.id into grant_id from private.moodboard_image_pilot_grants g
 join public.projects p on p.id=g.project_id and p.organization_id=g.organization_id and p.owner_id=g.actor_id and p.archived_at is null and p.status='active'
 join public.organization_memberships m on m.organization_id=g.organization_id and m.user_id=g.actor_id and m.status='active' and m.member_kind='team'
 join public.work_items w on w.id=g.card_id and w.organization_id=g.organization_id and w.project_id=g.project_id and w.deleted_at is null
 join public.brand_deliverable_cards c on c.work_item_id=w.id and c.organization_id=g.organization_id and c.project_id=g.project_id and c.brand_kind='mood_board'
 join public.design_creative_briefs b on b.engagement_work_item_id=w.id and b.organization_id=g.organization_id and b.visibility='official' and b.frozen_version_id=g.brief_version_id and b.engagement_service_id=c.engagement_service_id
 where g.organization_id=p_org and g.actor_id=p_actor and g.expires_at>clock_timestamp()
 and g.brief_version_id::text=p_request->>'creative_brief_version_id' and g.connection_id::text=p_request->>'connector_connection_id'
 and p_request->>'organization_id'=p_org::text and p_request#>>'{context,kind}'='engagement'
 and p_request#>>'{context,id}'=b.engagement_id::text;
 return grant_id;
end;$$;
revoke all on function private.moodboard_image_pilot_id(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.authorize_moodboard_image_pilot(p_org uuid,p_project uuid,p_actor uuid,p_card uuid,p_version uuid,p_connection uuid,p_until timestamptz,p_evidence text)
returns uuid language plpgsql security definer set search_path='' as $$
declare existing private.moodboard_image_pilot_grants; request jsonb; brief public.design_creative_briefs;
begin
 -- Pilot rollout is explicitly restricted to Raahban; other projects cannot enroll.
 if p_project is distinct from 'a4556902-376b-4c5f-b1ca-f1b5a9fadb90'::uuid or p_until is null or p_until<=clock_timestamp() or p_until>clock_timestamp()+interval '7 days' then raise exception 'Exact Raahban pilot and bounded expiry required';end if;
 perform private.n1c_require_scope(p_org,p_project,p_actor);
 perform 1 from public.projects where id=p_project and organization_id=p_org and owner_id=p_actor and status='active' and archived_at is null for update;
 if not found then raise exception 'Current project owner required' using errcode='42501';end if;
 select * into strict brief from public.design_creative_briefs where organization_id=p_org and engagement_work_item_id=p_card and frozen_version_id=p_version and visibility='official';
 request:=jsonb_build_object('organization_id',p_org,'context',jsonb_build_object('kind','engagement','id',brief.engagement_id,'service_id',brief.engagement_service_id),
 'creative_brief_version_id',p_version,'connector_connection_id',p_connection,'provider','higgsfield','model_id','ideogram/v4.0','settings','{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb,'output_count',1,'input_versions','[]'::jsonb,'prompt_checksum',repeat('0',64));
 perform public.prepare_design_media_request(p_org,p_actor,request);
 select * into existing from private.moodboard_image_pilot_grants where project_id=p_project;
 if found then
  if (existing.organization_id,existing.actor_id,existing.card_id,existing.brief_version_id,existing.connection_id,existing.expires_at,existing.authorization_evidence)
   is distinct from (p_org,p_actor,p_card,p_version,p_connection,p_until,p_evidence) then raise exception 'Pilot already authorized; recover original grant';end if;
  return existing.id;
 end if;
 insert into private.moodboard_image_pilot_grants(organization_id,project_id,actor_id,card_id,brief_version_id,connection_id,expires_at,authorization_evidence)
 values(p_org,p_project,p_actor,p_card,p_version,p_connection,p_until,p_evidence) returning * into existing;
 if private.moodboard_image_pilot_id(p_org,p_actor,request) is null then raise exception 'Exact Mood board scope required';end if;
 return existing.id;
end;$$;
revoke all on function public.authorize_moodboard_image_pilot(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.authorize_moodboard_image_pilot(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,text) to service_role;

create function public.read_moodboard_image_pilot(p_org uuid,p_actor uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare grant_id uuid;
begin
 perform public.prepare_design_media_request(p_org,p_actor,p_request);
 grant_id:=private.moodboard_image_pilot_id(p_org,p_actor,p_request);
 return jsonb_build_object('enabled',grant_id is not null);
end;$$;
revoke all on function public.read_moodboard_image_pilot(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.read_moodboard_image_pilot(uuid,uuid,jsonb) to service_role;

-- Keep the established quote/claim/receipt pipeline. Modify only its historical
-- reconciliation gate for a currently authorized pilot request. All changes fail
-- closed if the installed function no longer matches the reviewed implementation.
do $migration$
declare definition text; before_text text; after_text text;
begin
 definition:=pg_get_functiondef('public.claim_design_media_generation(uuid,uuid,uuid,uuid,jsonb,text,jsonb)'::regprocedure);
 before_text:='if exists(select 1 from private.ai_execution_budget_reservations where organization_id=p_org and cycle_month<>cycle';
 after_text:='if private.moodboard_image_pilot_id(p_org,p_actor,p_request) is null and (exists(select 1 from private.ai_execution_budget_reservations where organization_id=p_org and cycle_month<>cycle';
 if strpos(definition,before_text)=0 then raise exception 'Claim reconciliation gate changed';end if;
 definition:=replace(definition,before_text,after_text);
 before_text:='then raise exception ''Prior-cycle unresolved costs require reconciliation''';
 if strpos(definition,before_text)=0 then raise exception 'Claim reconciliation suffix changed';end if;
 definition:=replace(definition,before_text,') then raise exception ''Prior-cycle unresolved costs require reconciliation''');
 before_text:='if unknown_count>0 then raise exception ''Unmeasured AI cost requires reconciliation''';
 if strpos(definition,before_text)=0 then raise exception 'Claim unknown cost gate changed';end if;
 definition:=replace(definition,before_text,'if unknown_count>0 and private.moodboard_image_pilot_id(p_org,p_actor,p_request) is null then raise exception ''Unmeasured AI cost requires reconciliation''');
 execute definition;

 definition:=pg_get_functiondef('private.reserve_design_media_test_budget()'::regprocedure);
 before_text:='select * into budget from private.design_media_test_budgets where organization_id=new.organization_id for update;';
 if strpos(definition,before_text)=0 then raise exception 'Test budget reservation gate changed';end if;
 after_text:=$patch$
 if new.design_media_job_id is not null then
  select * into job from private.design_media_generation_jobs where id=new.design_media_job_id and organization_id=new.organization_id;
  if private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request) is not null then
   -- Grant row serializes different operation IDs. Unique grant use consumes the
   -- only attempt even when output/billing later becomes unknown.
   perform 1 from private.moodboard_image_pilot_grants where id=private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request) for update;
   if new.status<>'reserved' or job.status<>'claimed' or new.actor_id<>job.actor_id or new.max_cost_microusd<=0 or new.max_cost_microusd>2000000 then raise exception 'Exact one-image pilot reservation required';end if;
   insert into private.moodboard_image_pilot_uses(grant_id,job_id,reservation_id)
    values(private.moodboard_image_pilot_id(new.organization_id,new.actor_id,job.request),job.id,new.id);
   return new;
  end if;
 end if;
 select * into budget from private.design_media_test_budgets where organization_id=new.organization_id for update;
 $patch$;
 execute replace(definition,before_text,after_text);

 definition:=pg_get_functiondef('public.reconcile_design_media_budget(uuid,uuid,uuid,uuid,bigint,text)'::regprocedure);
 before_text:='if q.price_basis=''estimated'' then';
 if strpos(definition,before_text)=0 then raise exception 'Media reconciliation estimate accounting changed';end if;
 -- A separately authorized pilot has its own immutable use; never charge its
 -- later measured overage to an unrelated historical test enrollment.
 execute replace(definition,before_text,'if q.price_basis=''estimated'' and not exists(select 1 from private.moodboard_image_pilot_uses where job_id=p_job_id and reservation_id=reservation.id) then');

 definition:=pg_get_functiondef('public.read_design_media_readiness(uuid,uuid,jsonb)'::regprocedure);
 before_text:='perform public.prepare_design_media_request(p_org,p_actor,p_request);';
 if strpos(definition,before_text)=0 then raise exception 'Readiness preflight changed';end if;
 after_text:=$patch$
 perform public.prepare_design_media_request(p_org,p_actor,p_request);
 if private.moodboard_image_pilot_id(p_org,p_actor,p_request) is not null then
  if exists(select 1 from private.moodboard_image_pilot_uses where grant_id=private.moodboard_image_pilot_id(p_org,p_actor,p_request)) then
   return jsonb_build_object('configurations','[]'::jsonb,'reason','pilot_consumed');
  end if;
  select * into row from private.design_media_rates where organization_id=p_org and provider=p_request->>'provider' and model_id=p_request->>'model_id' and settings=p_request->'settings' order by created_at desc,id desc limit 1;
  if not found or row.verified_at>clock_timestamp() or row.valid_until<=clock_timestamp() or row.unit_max_charge_microusd>2000000 then return jsonb_build_object('configurations','[]'::jsonb,'reason','pricing');end if;
  return jsonb_build_object('configurations',jsonb_build_array(jsonb_build_object('request',p_request,'price_basis',row.price_basis,'total_microusd',row.unit_max_charge_microusd,'valid_until',row.valid_until)),'reason',null);
 end if;
 $patch$;
 execute replace(definition,before_text,after_text);
end;$migration$;
notify pgrst,'reload schema';
commit;

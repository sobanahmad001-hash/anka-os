-- Separate opt-in per account and project. The queue remains read-only.
-- No grant is seeded here. Withdrawing queue membership immediately suspends
-- access but preserves the spend ledger, including uncertain attempts.
create table private.project_designer_workshops (
  project_id uuid not null references public.projects(id),
  actor_id uuid not null references auth.users(id),
  enabled boolean not null default true,
  cap_microusd bigint not null default 5000000 check (cap_microusd between 0 and 5000000),
  conversation_id uuid unique references public.department_chat_conversations(id),
  created_at timestamptz not null default now(),
  primary key(project_id,actor_id)
);
create table private.project_designer_selections (
  project_id uuid not null,
  actor_id uuid not null,
  operation_key uuid primary key,
  kind text not null check(kind in ('image','video')),
  aspect text not null check(aspect in ('1:1','16:9','9:16')),
  prompt text not null check(length(prompt) between 1 and 2000),
  quote_id uuid unique not null references private.design_media_quotes(id),
  ceiling bigint not null check(ceiling between 1 and 2000000),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(project_id,actor_id) references private.project_designer_workshops(project_id,actor_id)
);
create unique index project_designer_one_attempt_per_kind
  on private.project_designer_selections(project_id,actor_id,kind) where accepted_at is not null;
create index project_designer_selection_history on private.project_designer_selections(project_id,actor_id,created_at);
create table private.project_designer_reels (
  id uuid primary key,
  project_id uuid not null,
  actor_id uuid not null,
  title text not null check(length(title) between 1 and 180),
  frames jsonb not null check(jsonb_array_length(frames) between 1 and 10),
  created_at timestamptz not null default now(),
  foreign key(project_id,actor_id) references private.project_designer_workshops(project_id,actor_id)
);
create index project_designer_reel_history on private.project_designer_reels(project_id,actor_id,created_at desc);
alter table private.project_designer_workshops enable row level security;
alter table private.project_designer_selections enable row level security;
alter table private.project_designer_reels enable row level security;
revoke all on private.project_designer_workshops, private.project_designer_selections,
  private.project_designer_reels from public, anon, authenticated, anka_design_only, service_role;

-- All account, organisation, project, job and pricing identities are derived
-- server-side. This function is called only after Edge verifies a Design JWT.
create function public.project_designer_media(p_actor uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  proj uuid:=(p_input->>'project_id')::uuid; org uuid; project_name text;
  act text:=p_input->>'action'; op uuid:=(p_input->>'operation_id')::uuid;
  media_type text:=p_input->>'kind'; ratio text:=p_input->>'aspect'; instructions text:=btrim(p_input->>'prompt');
  w private.project_designer_workshops; sel private.project_designer_selections;
  q private.design_media_quotes; job private.design_media_generation_jobs;
  budget private.design_media_test_budgets; balance bigint; available text[]:='{}'; ok boolean;
  cycle date:=date_trunc('month',timezone('UTC',clock_timestamp()))::date;
  ctx jsonb; jobs jsonb; reels jsonb; frame jsonb; frames jsonb:=p_input->'frames'; title_in text:=btrim(p_input->>'title');
  rid uuid:=(p_input->>'request_id')::uuid; total_ms integer:=0;
  model text; cfg jsonb; conn uuid; content jsonb; digest text; saved jsonb;
  request_data jsonb; ready jsonb; price jsonb; quote_expiry timestamptz; brief_id uuid;
begin
  select g.* into w from private.project_designer_workshops g
    where g.actor_id=p_actor and g.project_id=proj and g.enabled for update;
  if found then
    select p.organization_id,p.name into org,project_name from public.projects p
      join public.organizations o on o.id=p.organization_id and o.status='active'
      join private.project_design_queue_members a on a.project_id=p.id and a.user_id=p_actor
      join public.organization_memberships m on m.organization_id=p.organization_id and m.user_id=a.user_id
      join auth.users u on u.id=m.user_id
      where p.id=proj and p.archived_at is null and p.status='active' and m.status='active'
        and m.member_kind='team' and m.department_id='design' and m.role='contributor'
        and u.raw_app_meta_data->>'workspace_scope'='design' and u.deleted_at is null
        and (u.banned_until is null or u.banned_until<=clock_timestamp())
      for share of p,a,m,u,o;
  end if;
  if org is null then
    if act='list' then return '{"enabled":false}'::jsonb; end if;
    raise insufficient_privilege;
  end if;
  ctx:=jsonb_build_object('kind','private','id',w.conversation_id);
  if act in ('refresh','original') then
    select j.* into strict job from private.design_media_generation_jobs j
      join private.project_designer_selections s on s.operation_key=j.operation_key and s.quote_id=j.quote_id
      where s.actor_id=p_actor and s.project_id=proj and s.accepted_at is not null and j.organization_id=org
        and j.actor_id=p_actor and j.id=(p_input->>'job_id')::uuid and j.request->'context'=ctx;
    perform private.require_design_media_history(org,p_actor,job.request);
    return jsonb_build_object('org',org,'job_id',job.id,'operation_key',job.operation_key);
  end if;
  if act='save_reel' then
    if rid is null or coalesce(length(title_in),0) not between 1 and 180 or jsonb_typeof(frames) is distinct from 'array'
       or jsonb_array_length(frames) not between 1 and 10 or
       (select count(distinct value->>'output_id') from jsonb_array_elements(frames))<>jsonb_array_length(frames)
       then raise invalid_parameter_value; end if;
    for frame in select value from jsonb_array_elements(frames) loop
      if frame - array['job_id','output_id','checksum','duration_ms','start_ms','fit','caption','aspect','audio']::text[] <> '{}'::jsonb
         or jsonb_typeof(frame->'caption') is distinct from 'string' or length(frame->>'caption')>120
         or coalesce(frame->>'aspect','') not in ('9:16','1:1','16:9') or frame->>'aspect' is distinct from frames->0->>'aspect'
         or coalesce(frame->>'audio','silent') not in ('preserve','silent') or frame->>'audio' is distinct from frames->0->>'audio'
         or coalesce(frame->>'fit','') not in ('cover','contain') or coalesce(frame->>'checksum','') !~ '^[a-f0-9]{64}$'
         or jsonb_typeof(frame->'duration_ms') is distinct from 'number' or jsonb_typeof(frame->'start_ms') is distinct from 'number'
         or (frame->>'duration_ms')::integer not between 1000 and 10000 or (frame->>'start_ms')::integer not between 0 and 300000
         then raise invalid_parameter_value; end if;
      total_ms:=total_ms+(frame->>'duration_ms')::integer;
      select j.* into strict job from private.design_media_generation_jobs j
        join private.project_designer_selections s on s.operation_key=j.operation_key and s.quote_id=j.quote_id
        where s.actor_id=p_actor and s.project_id=proj and s.accepted_at is not null and j.organization_id=org
          and j.actor_id=p_actor and j.id=(frame->>'job_id')::uuid and j.request->'context'=ctx and j.status='ready'
          and exists (select from jsonb_array_elements(j.output_manifest) outp where outp->>'id'=frame->>'output_id'
            and outp->>'checksum'=frame->>'checksum' and outp->>'mime_type' in ('image/png','image/jpeg','video/mp4','video/quicktime'));
      perform private.require_design_media_history(org,p_actor,job.request);
    end loop;
    if total_ms>60000 then raise invalid_parameter_value; end if;
    insert into private.project_designer_reels(id,project_id,actor_id,title,frames)
      values(rid,proj,p_actor,title_in,frames) on conflict(id) do nothing;
    if not exists(select from private.project_designer_reels r where r.id=rid and r.project_id=proj and r.actor_id=p_actor
      and r.title=title_in and r.frames=p_input->'frames') then raise unique_violation;end if;
    return jsonb_build_object('id',rid);
  end if;

  select w.cap_microusd-coalesce(sum(s.ceiling),0) into balance from private.project_designer_selections s
    where s.actor_id=p_actor and s.project_id=proj and s.accepted_at is not null;
  -- Require current verified prices. Never opt in to estimates or a prepaid bypass.
  select * into budget from private.design_media_test_budgets b where b.organization_id=org;
  ok:=(not found or (budget.state='verified' and budget.verified_at<=clock_timestamp() and budget.verified_until>clock_timestamp()
      and budget.limit_microusd>budget.consumed_microusd+budget.overage_microusd))
    and exists(select from private.ai_execution_budget_limits l where l.organization_id=org)
    and not exists(select from private.ai_execution_budget_reservations x where x.organization_id=org and x.cycle_month<>cycle and x.status in ('reserved','uncertain'))
    and not exists(select from private.ai_execution_step_budget_reservations x where x.organization_id=org and x.cycle_month<>cycle and x.status in ('reserved','uncertain'));
  if act='list' then
    if ok then
      with latest as (
        select distinct on (r.model_id,r.settings) r.* from private.design_media_rates r
          where r.organization_id=org and r.provider='higgsfield' and r.model_id in ('higgsfield-ai/soul/v2/standard','alibaba/wan-3.0/text-to-video')
          order by r.model_id,r.settings,r.created_at desc,r.id desc
      ), choices as (
        select case when l.model_id='higgsfield-ai/soul/v2/standard' then 'image' else 'video' end as kind
        from latest l where l.price_basis='verified' and l.verified_at<=clock_timestamp() and l.valid_until>clock_timestamp()
          and l.unit_max_charge_microusd between 1 and least(2000000,balance)
          and l.settings->>'resolution'='720p' and (l.settings->>'aspect_ratio' in ('16:9','9:16') or
            (l.settings->>'aspect_ratio'='1:1' and l.model_id='higgsfield-ai/soul/v2/standard'))
          and (case when l.model_id='higgsfield-ai/soul/v2/standard' then l.settings-'aspect_ratio'='{"resolution":"720p","enhance_prompt":false}'::jsonb
            else l.settings-'aspect_ratio'='{"resolution":"720p","duration":5,"generate_audio":false,"enable_thinking":false}'::jsonb end)
      )
      select coalesce(array_agg(distinct c.kind),'{}') into available from choices c
        where not exists(select from private.project_designer_selections s where s.actor_id=p_actor and s.project_id=proj
          and s.kind=c.kind and s.accepted_at is not null);
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',j.id,'created_at',j.created_at,'status',j.status,'kind',s.kind,
      'prompt',s.prompt,'aspect',s.aspect,'outputs',coalesce((select jsonb_agg(jsonb_build_object('id',outp->'id',
      'mime_type',outp->'mime_type','checksum',outp->'checksum','byte_length',outp->'byte_length'))
      from jsonb_array_elements(j.output_manifest) outp where j.status='ready'),'[]'::jsonb)) order by j.created_at desc),'[]'::jsonb)
      into jobs from private.design_media_generation_jobs j join private.project_designer_selections s
        on s.operation_key=j.operation_key and s.quote_id=j.quote_id where j.organization_id=org and j.actor_id=p_actor
        and s.actor_id=p_actor and s.project_id=proj and s.accepted_at is not null and j.request->'context'=ctx;
    select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'frames',r.frames,'format','reel','delay_ms',1000)
      order by r.created_at desc),'[]'::jsonb) into reels from (select * from private.project_designer_reels z
        where z.project_id=proj and z.actor_id=p_actor order by z.created_at desc limit 50) r;
    return jsonb_build_object('enabled',true,'jobs',jobs,'reels',reels,'remaining_microusd',greatest(0,balance),
      'available_kinds',available,'can_generate',cardinality(available)>0);
  end if;

  if act is null or act not in ('quote','generate') or op is null or coalesce(media_type,'') not in ('image','video')
     or coalesce(ratio,'') not in ('16:9','9:16','1:1') or (media_type='video' and ratio='1:1')
     or coalesce(length(instructions),0) not between 1 and 2000 then raise invalid_parameter_value; end if;
  select * into sel from private.project_designer_selections s where s.operation_key=op;
  if found then
    if (sel.actor_id,sel.project_id,sel.kind,sel.aspect,sel.prompt) is distinct from
       (p_actor,proj,media_type,ratio,instructions) then raise insufficient_privilege; end if;
    if act='generate' and (p_input->'cost_microusd') is distinct from to_jsonb(sel.ceiling) then raise invalid_parameter_value; end if;
    if act='generate' and sel.accepted_at is not null then
      select j.* into job from private.design_media_generation_jobs j where j.organization_id=org and j.actor_id=p_actor
        and j.operation_key=op and j.quote_id=sel.quote_id and j.request->'context'=ctx;
      if found then return jsonb_build_object('org',org,'job_id',job.id,'status',job.status); end if;
    end if;
    if sel.expires_at<=clock_timestamp() or not coalesce(ok,false) then raise object_not_in_prerequisite_state; end if;
    if act='quote' then return jsonb_build_object('cost_microusd',sel.ceiling,'expires_at',sel.expires_at); end if;
    select * into strict q from private.design_media_quotes x where x.id=sel.quote_id and x.actor_id=p_actor
      and x.organization_id=org and x.request->'context'=ctx and x.price_basis='verified'
      and x.total_max_charge_microusd=sel.ceiling and x.valid_until>clock_timestamp();
    select v.creative_brief_id into strict brief_id from public.design_creative_brief_versions v
      where v.id=(q.request->>'creative_brief_version_id')::uuid and v.created_by=p_actor and v.organization_id=org;
    -- Reserve on confirmation, not on success. Concurrent confirmations serialize
    -- on the workshop row. Ambiguous provider outcomes do not replenish a slot.
    if sel.accepted_at is null then
      if balance<sel.ceiling then raise object_not_in_prerequisite_state; end if;
      update private.project_designer_selections set accepted_at=clock_timestamp() where operation_key=op;
    end if;
    return jsonb_build_object('org',org,'operation_key',op,'creative_brief_id',brief_id,'quote',to_jsonb(q));
  end if;
  if act<>'quote' or not coalesce(ok,false) or balance<1 or exists(
    select from private.project_designer_selections s where s.project_id=proj and s.actor_id=p_actor
      and s.kind=media_type and s.accepted_at is not null)
    or (select count(*) from private.project_designer_selections s where s.project_id=proj and s.actor_id=p_actor
      and s.created_at>now()-interval '1 hour')>=12 then raise object_not_in_prerequisite_state; end if;

  -- A dedicated private context has no project-wide service or publishing rights.
  -- It is provisioned only when an exact verified quote is actually available.
  if media_type='image' then
    model:='higgsfield-ai/soul/v2/standard';
    cfg:=jsonb_build_object('resolution','720p','aspect_ratio',ratio,'enhance_prompt',false);
  else
    model:='alibaba/wan-3.0/text-to-video';
    cfg:=jsonb_build_object('duration',5,'resolution','720p','aspect_ratio',ratio,'generate_audio',false,'enable_thinking',false);
  end if;
  select c.id into strict conn from public.integration_connections c where c.organization_id=org and c.provider='higgsfield'
    and c.status='verified' and c.archived_at is null and not exists(select from public.integration_connection_departments d where d.connection_id=c.id)
    and not exists(select from public.integration_connection_engagements e where e.connection_id=c.id);
  if w.conversation_id is null then
    insert into public.department_chat_conversations(organization_id,department_id,owner_id,title,context_kind)
      values(org,'design',p_actor,left(project_name,130)||' | Private creative drafts','department_private') returning id into w.conversation_id;
    update private.project_designer_workshops set conversation_id=w.conversation_id where actor_id=p_actor and project_id=proj;
    ctx:=jsonb_build_object('kind','private','id',w.conversation_id);
  end if;
  content:=jsonb_build_object('title',left(project_name,130)||' | '||media_type||' '||ratio,
    'purpose','Draft creative for '||project_name,'output_type',case when media_type='image' then 'image' else 'social' end,
    'audience','Visitors and prospective customers of '||project_name,'objective','Prepare one review draft',
    'placement_destination',case when ratio='16:9' then 'Website' else 'Social media' end,
    'instructions',instructions,'exclusions_constraints','Exclude logos, personal data and unverified claims.',
    'rights_notes','Original artwork for review. Check usage rights before release.',
    'requested_outputs',jsonb_build_array(media_type||' '||ratio));
  -- Normalized brief shape has only strings and a one-item string array.
  select encode(sha256(convert_to('{'||string_agg(to_jsonb(k)::text||':'||v::text,',' order by k collate "C")||'}','UTF8')),'hex')
    into digest from jsonb_each(content) as kv(k,v);
  saved:=public.save_design_creative_brief_version(org,p_actor,null,'private',null,null,null,null,null,0,gen_random_uuid(),
    content,digest,jsonb_build_object('valid',true,'output_type',content->'output_type','missing','[]'::jsonb,'unsupported',false));
  perform public.freeze_design_creative_brief_version(org,p_actor,(saved#>>'{brief,id}')::uuid,(saved#>>'{version,id}')::uuid,
    (saved#>>'{brief,revision}')::integer,gen_random_uuid());
  request_data:=public.prepare_design_media_request(org,p_actor,jsonb_build_object('organization_id',org,
    'context',ctx,'creative_brief_version_id',saved#>>'{version,id}','connector_connection_id',conn,'provider','higgsfield',
    'model_id',model,'settings',cfg,'output_count',1,'input_versions','[]'::jsonb,'prompt_checksum',repeat('0',64)))->'request';
  ready:=public.read_design_media_readiness(org,p_actor,request_data);
  select value into strict price from jsonb_array_elements(ready->'configurations')
    where value->'request'=request_data and value->>'price_basis'='verified';
  saved:=public.quote_design_media_request(org,p_actor,request_data);
  select x.* into strict q from private.design_media_quotes x where x.id=(saved->>'id')::uuid
    and x.organization_id=org and x.actor_id=p_actor;
  if q.price_basis is distinct from 'verified' or q.total_max_charge_microusd not between 1 and least(balance,2000000)
    or q.total_max_charge_microusd is distinct from (price->>'total_microusd')::bigint then raise object_not_in_prerequisite_state; end if;
  quote_expiry:=least(q.valid_until,(price->>'valid_until')::timestamptz,clock_timestamp()+interval '10 minutes');
  insert into private.project_designer_selections(project_id,actor_id,operation_key,kind,aspect,prompt,quote_id,ceiling,expires_at)
    values(proj,p_actor,op,media_type,ratio,instructions,q.id,q.total_max_charge_microusd,quote_expiry);
  return jsonb_build_object('cost_microusd',q.total_max_charge_microusd,'expires_at',quote_expiry);
end; $$;
revoke all on function public.project_designer_media(uuid,jsonb) from public,anon,authenticated,anka_design_only;
grant execute on function public.project_designer_media(uuid,jsonb) to service_role;
notify pgrst,'reload schema';

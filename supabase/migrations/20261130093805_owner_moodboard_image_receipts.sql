begin;
set local lock_timeout='5s';
-- Keep the existing owner/RLS workstream operation, accepting the exact Moodboard leaf too.
create or replace function public.ensure_brand_design_workstream(p_project uuid,p_service uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid();org uuid;stream_id uuid;
begin
 select p.organization_id into org from public.projects p where p.id=p_project and p.owner_id=actor and p.archived_at is null and public.is_team_organization_member(p.organization_id);
 if not found then raise exception 'An active project owner is required' using errcode='42501';end if;
 perform 1 from public.engagement_services s join public.engagements e on e.id=s.engagement_id and e.organization_id=org
 join public.service_catalog c on c.id=s.service_id and c.organization_id=org
 where e.project_id=p_project and s.id=p_service and s.organization_id=org and s.status='active' and c.department_id='design'
 and c.slug in ('brand_visual_identity','setup_design_logo_design','setup_design_visual_identity','setup_design_brand_guidelines','setup_design_moodboard');
 if not found then raise exception 'An active visual identity or Moodboard service on this project is required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));
 select id into stream_id from public.workstreams where project_id=p_project and organization_id=org and department_id='design' order by created_at,id limit 1;
 if found then return stream_id;end if;
 insert into public.workstreams(organization_id,project_id,department_id,name,status,owner_id,client_visible,started_at)
 values(org,p_project,'design','Design','active',actor,false,now()) returning id into stream_id;
 return stream_id;
end;$$;
revoke all on function public.ensure_brand_design_workstream(uuid,uuid) from public,anon;
grant execute on function public.ensure_brand_design_workstream(uuid,uuid) to authenticated;
-- Owner acceptance of AI originals is distinct from internal quality review.
-- Existing deliverable approvals and their different-author rule are unchanged.
create table private.moodboard_image_outputs (
  organization_id uuid not null references public.organizations(id),
  project_id uuid not null references public.projects(id),
  source_card_id uuid not null references public.work_items(id),
  job_id uuid not null references private.design_media_generation_jobs(id),
  output_id text not null,
  checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,output_id)
);
create table private.moodboard_image_owner_approvals (
  organization_id uuid not null,
  output_id text not null,
  checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,output_id),
  foreign key(organization_id,output_id) references private.moodboard_image_outputs(organization_id,output_id)
);
create table private.moodboard_image_card_uses (
  organization_id uuid not null,
  output_id text not null,
  card_id uuid not null references public.work_items(id),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,output_id,card_id),
  foreign key(organization_id,output_id) references private.moodboard_image_outputs(organization_id,output_id)
);
alter table private.moodboard_image_outputs enable row level security;
alter table private.moodboard_image_owner_approvals enable row level security;
alter table private.moodboard_image_card_uses enable row level security;
revoke all on private.moodboard_image_outputs,private.moodboard_image_owner_approvals,private.moodboard_image_card_uses from public,anon,authenticated,service_role;

create function private.moodboard_image_command(p_org uuid,p_project uuid,p_card uuid,p_action text,p_operation uuid default null,p_output text default null,p_checksum text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); target public.work_items; project public.projects; job private.design_media_generation_jobs;
 source private.moodboard_image_outputs; output jsonb; brief public.design_creative_briefs; result jsonb;
begin
 if actor is null or p_action is null or p_action not in ('read','record','approve','reuse') then raise exception 'Authenticated supported image action required' using errcode='42501';end if;
 select * into strict project from public.projects where id=p_project and organization_id=p_org and archived_at is null for share;
 perform private.n1c_require_scope(p_org,p_project,actor);
 select * into strict target from public.work_items where id=p_card and organization_id=p_org and project_id=p_project and deleted_at is null for share;
 if p_action<>'read' and project.owner_id is distinct from actor then raise exception 'Current project owner approval required' using errcode='42501';end if;
 if p_action<>'read' then
  if p_output is null or p_checksum is null or p_checksum !~ '^[a-f0-9]{64}$' then raise exception 'Exact original output required' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||':moodboard:'||p_output,0));
  if p_action='record' then
   select * into strict job from private.design_media_generation_jobs where organization_id=p_org and actor_id=actor and operation_key=p_operation and status='ready' for share;
   perform private.require_design_media_history(p_org,actor,job.request);
   select value into output from jsonb_array_elements(job.output_manifest) where value->>'id'=p_output;
   if output is null or output->>'checksum' is distinct from p_checksum or output->>'mime_type' not in ('image/png','image/jpeg') or job.request->>'provider' is distinct from 'higgsfield' or job.request->>'output_count' is distinct from '1' then raise exception 'Exact ready single Higgsfield image required';end if;
   select b.* into strict brief from public.design_creative_briefs b join public.design_creative_brief_versions v on v.creative_brief_id=b.id and v.organization_id=b.organization_id
    where v.id=(job.request->>'creative_brief_version_id')::uuid and b.organization_id=p_org and b.visibility='official'
    and b.engagement_id=target.engagement_id and b.engagement_work_item_id=p_card and b.project_task_id is null;
   perform 1 from public.brand_deliverable_cards c where c.work_item_id=p_card and c.organization_id=p_org and c.project_id=p_project and c.brand_kind='mood_board' and c.engagement_service_id=brief.engagement_service_id;
   if not found then raise exception 'Original Mood board card required' using errcode='42501';end if;
   insert into private.moodboard_image_outputs(organization_id,project_id,source_card_id,job_id,output_id,checksum,recorded_by)
    values(p_org,p_project,p_card,job.id,p_output,p_checksum,actor) on conflict do nothing;
  end if;
  select * into strict source from private.moodboard_image_outputs where organization_id=p_org and output_id=p_output and project_id=p_project and checksum=p_checksum;
  select * into strict job from private.design_media_generation_jobs where id=source.job_id and organization_id=p_org and actor_id=actor and status='ready';
  perform private.require_design_media_history(p_org,actor,job.request);
  if p_action in ('record','approve') and source.source_card_id<>p_card then raise exception 'Reopen the original Mood board card';end if;
  if p_action='approve' then
   insert into private.moodboard_image_owner_approvals(organization_id,output_id,checksum,approved_by) values(p_org,p_output,p_checksum,actor) on conflict do nothing;
  end if;
  if p_action='reuse' then
   perform 1 from private.moodboard_image_owner_approvals where organization_id=p_org and output_id=p_output and checksum=p_checksum;
   if not found or source.source_card_id=p_card then raise exception 'Choose an approved image and another card in this project';end if;
  end if;
  if p_action in ('record','reuse') then
   insert into private.moodboard_image_card_uses(organization_id,output_id,card_id,recorded_by) values(p_org,p_output,p_card,actor) on conflict do nothing;
  end if;
 end if;
 for job in select j.* from private.moodboard_image_card_uses u join private.moodboard_image_outputs s using(organization_id,output_id)
  join private.design_media_generation_jobs j on j.id=s.job_id and j.organization_id=s.organization_id
  where u.organization_id=p_org and u.card_id=p_card and s.project_id=p_project and j.actor_id=actor
 loop perform private.require_design_media_history(p_org,actor,job.request);end loop;
 select coalesce(jsonb_agg(jsonb_build_object('output_id',s.output_id,'checksum',s.checksum,'source_card_id',s.source_card_id,
  'approved_by',a.approved_by,'approved_at',a.approved_at,'job',jsonb_build_object('id',j.id,'operation_key',j.operation_key,'status',j.status,'request',j.request,'created_at',j.created_at,'outputs',j.output_manifest)) order by s.created_at),'[]'::jsonb)
 into result from private.moodboard_image_card_uses u join private.moodboard_image_outputs s using(organization_id,output_id)
 join private.design_media_generation_jobs j on j.id=s.job_id and j.organization_id=s.organization_id
 left join private.moodboard_image_owner_approvals a on a.organization_id=s.organization_id and a.output_id=s.output_id
 where u.organization_id=p_org and u.card_id=p_card and s.project_id=p_project and j.actor_id=actor;
 return result;
end;$$;
revoke all on function private.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function private.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text) to authenticated;
create function public.moodboard_image_command(p_org uuid,p_project uuid,p_card uuid,p_action text,p_operation uuid default null,p_output text default null,p_checksum text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select private.moodboard_image_command(p_org,p_project,p_card,p_action,p_operation,p_output,p_checksum)
$$;
revoke all on function public.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.moodboard_image_command(uuid,uuid,uuid,text,uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;

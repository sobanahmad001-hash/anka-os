-- The media index contains labels, never the job's private prompt, URL or bytes.
create table private.workshop_placements (
  operation_key uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  card_kind text not null, card_id uuid not null, section text not null check (length(section) between 1 and 90)
);
create index workshop_by_designer on private.workshop_placements(project_id, actor_id);
alter table private.workshop_placements enable row level security;
revoke all on private.workshop_placements from public, anon, authenticated, anka_design_only, service_role;

create or replace function private.workshop_visuals(p_project uuid,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $ws$
declare
  actor uuid:=auth.uid(); org uuid; conv uuid; items jsonb; op uuid; location text; labels jsonb; reusable jsonb;
begin
  if actor is null or auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null
     or p_input is null or jsonb_typeof(p_input)<>'object' or octet_length(p_input::text)>1500 then
    raise insufficient_privilege;
  end if;
  select q.items,p.organization_id,w.conversation_id into items,org,conv
    from public.my_project_design_queues() q
    join public.projects p on p.id=q.project_id and p.status='active'
    join private.project_designer_workshops w on w.actor_id=actor and w.enabled and w.project_id=q.project_id
    where q.project_id=p_project;
  if not found then raise insufficient_privilege; end if;

  if p_action='place' then
    location:=btrim(p_input->>'section');
    if coalesce(length(location),0) not between 1 and 90 or location ~ '[[:cntrl:]]' or
       not exists(select from jsonb_array_elements(items) c
            where c->>'id'=p_input->>'card' and c->>'kind'=p_input->>'kind') then raise invalid_parameter_value; end if;
    select s.operation_key into op from private.project_designer_selections s
    where s.actor_id=actor and s.project_id=p_project and (
      (s.operation_key=(p_input->>'operation')::uuid and s.expires_at>now() and (s.accepted_at is null or exists(select from private.workshop_placements prior where prior.operation_key=s.operation_key and prior.actor_id=actor and prior.project_id=p_project and prior.card_id::text=p_input->>'card' and prior.card_kind=p_input->>'kind' and prior.section=location)))
      or (s.accepted_at is not null and exists(select from private.design_media_generation_jobs j
        where j.id=(p_input->>'job')::uuid and j.organization_id=org and j.actor_id=actor and j.operation_key=s.operation_key
          and j.quote_id=s.quote_id and j.request->'context'=jsonb_build_object('kind','private','id',conv)))
    );
    if op is null or num_nonnulls(p_input->>'job',p_input->>'operation')<>1 then raise insufficient_privilege; end if;
    insert into private.workshop_placements as old(operation_key,project_id,actor_id,card_kind,card_id,section)
      values(op,p_project,actor,p_input->>'kind',(p_input->>'card')::uuid,location)
      on conflict(operation_key) do update set card_kind=excluded.card_kind,card_id=excluded.card_id,section=excluded.section
      where old.project_id=p_project and old.actor_id=actor;
    if not found then raise insufficient_privilege;end if;
    return '{"saved":true}'::jsonb;
  elsif p_action is distinct from 'list' then raise invalid_parameter_value;
  end if;
  select coalesce(jsonb_object_agg(j.id::text,jsonb_build_object('title',c->>'title','kind',w.card_kind,
      'card',w.card_id,'section',w.section,'page',case when c->>'source_kind'='page' then c->>'source_id' end)),'{}'::jsonb)
    into labels
    from private.workshop_placements w
    join private.project_designer_selections s on s.project_id=w.project_id and s.actor_id=w.actor_id
         and s.operation_key=w.operation_key and s.accepted_at is not null
    join private.design_media_generation_jobs j on j.organization_id=org and j.actor_id=actor and j.quote_id=s.quote_id
         and j.operation_key=s.operation_key and j.request->'context'=jsonb_build_object('kind','private','id',conv)
    join jsonb_array_elements(items) c on c->>'kind'=w.card_kind and c->>'id'=w.card_id::text
    where w.actor_id=actor and w.project_id=p_project;

  -- Keep the existing storage checks and any client approval requirement.
  select coalesce(jsonb_agg(distinct jsonb_build_object('id',f.id,'name',f.file_name,'digest',f.checksum,
    'type',f.mime_type,'path',f.storage_path,'page',b.source_id,'title',v.title,'version',v.id)),'[]'::jsonb)
    into reusable from private.project_work_briefs b
    join public.deliverable_versions v on v.project_id=b.project_id and v.id=b.approved_design_version
      and v.organization_id=org and v.withdrawn_at is null
    join public.files f on f.project_id=b.project_id and f.id=v.file_id and f.organization_id=org
    where b.project_id=p_project and b.source_kind='page' and b.ready and b.approved_version=b.version_id
      and v.review_status in ('ready_for_client_review','client_approved','delivered_published')
      and (not v.client_approval_required or v.review_status in ('client_approved','delivered_published'))
      and f.archived_at is null and f.storage_bucket='work-card-files' and f.checksum ~ '^[0-9a-f]{64}$'
      and f.mime_type in ('image/jpeg','image/png','video/mp4','video/quicktime')
      and private.design_card_file_allowed(f.storage_path,false);
  return jsonb_build_object('placements',labels,'approved',reusable);
end;$ws$;
revoke all on function private.workshop_visuals(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.workshop_visuals(uuid,text,jsonb) to anka_design_only;

create function public.workshop_visuals(p_project uuid, p_action text default 'list', p_input jsonb default '{}')
returns jsonb language sql security invoker set search_path=''
begin atomic
  select private.workshop_visuals(p_project,p_action,p_input);
end;
revoke all on function public.workshop_visuals(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.workshop_visuals(uuid,text,jsonb) to anka_design_only;

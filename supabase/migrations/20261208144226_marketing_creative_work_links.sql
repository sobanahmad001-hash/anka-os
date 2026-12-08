begin;
set local lock_timeout='5s';
create table private.marketing_creative_work_links (
 id uuid primary key, organization_id uuid not null references public.organizations(id),
 project_id uuid not null references public.projects(id), engagement_id uuid not null, service_id uuid not null,
 actor_id uuid not null references auth.users(id), target_kind text not null check(target_kind in ('project_task','engagement_work_item')),
 target_id uuid not null, source_key text not null, source jsonb not null, title text not null, format text not null,
 created_at timestamptz not null default clock_timestamp(),
 unique(organization_id,project_id,target_kind,target_id,source_key)
);
alter table private.marketing_creative_work_links enable row level security;
revoke all on private.marketing_creative_work_links from public,anon,authenticated,service_role;
create index marketing_creative_work_links_project on private.marketing_creative_work_links(organization_id,project_id,created_at);

create function public.link_marketing_creative_to_work(p_org uuid,p_project uuid,p_request uuid,p_target_kind text,p_target_id uuid,p_source jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.marketing_creative_work_links; composition private.marketing_creative_compositions;
 job private.design_media_generation_jobs; frames jsonb; frame jsonb; output jsonb;
 eng uuid; svc uuid; v_source_key text; label text; kind text;
begin
 perform private.project_shared_chat_access(p_org,p_project,'branding');
 perform 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
 where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active' and o.status='active' and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin','executive') or m.department_id='design') for share of m,o;
 if not found then raise insufficient_privilege;end if;
 if p_request is null or p_target_id is null or p_target_kind is null or p_target_kind not in ('project_task','engagement_work_item')
 or jsonb_typeof(p_source) is distinct from 'object' or octet_length(p_source::text)>2000 then raise exception 'Invalid creative link' using errcode='22023';end if;
 if p_source->>'kind'='composition' then
  select * into composition from private.marketing_creative_compositions where id=(p_source->>'id')::uuid and organization_id=p_org and project_id=p_project and actor_id=auth.uid();
  if not found or p_source<>jsonb_build_object('kind','composition','id',composition.id) then raise insufficient_privilege;end if;
  eng:=composition.engagement_id;svc:=composition.service_id;frames:=composition.frames;
  v_source_key:='composition:'||composition.id;label:=composition.title;kind:=composition.format;
 elsif p_source->>'kind'='original' then
  select * into job from private.design_media_generation_jobs where id=(p_source->>'job_id')::uuid and organization_id=p_org and actor_id=auth.uid() and status='ready';
  if not found or job.request->'context'->>'kind'<>'engagement' then raise insufficient_privilege;end if;
  eng:=(job.request->'context'->>'id')::uuid;svc:=(job.request->'context'->>'service_id')::uuid;
  if p_source<>jsonb_build_object('kind','original','job_id',job.id,'output_id',p_source->>'output_id','checksum',p_source->>'checksum') then raise exception 'Invalid original identity' using errcode='22023';end if;
  frames:=jsonb_build_array(p_source);v_source_key:='original:'||job.id||':'||(p_source->>'output_id');
  label:='Retained creative';kind:='original';
 else raise exception 'Choose an exact saved creative' using errcode='22023';end if;
 perform 1 from public.engagements e join public.engagement_services s on s.engagement_id=e.id and s.organization_id=e.organization_id
 join public.service_catalog sc on sc.id=s.service_id where e.id=eng and e.organization_id=p_org and e.project_id=p_project
 and s.id=svc and s.status='active' and sc.department_id='design' and sc.is_active;
 if not found then raise insufficient_privilege;end if;
 if p_target_kind='project_task' then
  perform 1 from public.tasks where id=p_target_id and organization_id=p_org and project_id=p_project and department_id='marketing' and archived_at is null for share;
 else
  perform 1 from public.work_items where id=p_target_id and organization_id=p_org and project_id=p_project and engagement_id=eng and department_id='marketing' and deleted_at is null for share;
 end if;
 if not found then raise insufficient_privilege;end if;
 for frame in select value from jsonb_array_elements(frames) loop
  select * into job from private.design_media_generation_jobs where id=(frame->>'job_id')::uuid and organization_id=p_org and actor_id=auth.uid() and status='ready';
  if not found or job.request->'context' is distinct from jsonb_build_object('kind','engagement','id',eng,'service_id',svc) then raise insufficient_privilege;end if;
  perform private.require_design_media_history(p_org,auth.uid(),job.request);
  select value into output from jsonb_array_elements(job.output_manifest) where value->>'id'=frame->>'output_id' and value->>'checksum'=frame->>'checksum';
  if not found then raise exception 'Exact original changed' using errcode='22023';end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into prior from private.marketing_creative_work_links where id=p_request;
 if found then
  if (prior.organization_id,prior.project_id,prior.actor_id,prior.target_kind,prior.target_id,prior.source) is distinct from (p_org,p_project,auth.uid(),p_target_kind,p_target_id,p_source) then raise exception 'Request already used for a different creative link' using errcode='22023';end if;
  return to_jsonb(prior);
 end if;
 insert into private.marketing_creative_work_links(id,organization_id,project_id,engagement_id,service_id,actor_id,target_kind,target_id,source_key,source,title,format)
 values(p_request,p_org,p_project,eng,svc,auth.uid(),p_target_kind,p_target_id,v_source_key,p_source,label,kind)
 on conflict(organization_id,project_id,target_kind,target_id,source_key) do nothing returning * into prior;
 if prior.id is null then
  select * into prior from private.marketing_creative_work_links l where l.organization_id=p_org and l.project_id=p_project and l.target_kind=p_target_kind and l.target_id=p_target_id and l.source_key=v_source_key;
  if prior.source is distinct from p_source then raise exception 'Linked original identity changed' using errcode='22023';end if;
 end if;
 return to_jsonb(prior);
end;$$;
create function public.list_marketing_creative_work_links(p_org uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.project_shared_chat_access(p_org,p_project,'marketing');
 if auth.uid() is null then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at desc) from private.marketing_creative_work_links l
 where l.organization_id=p_org and l.project_id=p_project),'[]'::jsonb);
end;$$;
revoke all on function public.link_marketing_creative_to_work(uuid,uuid,uuid,text,uuid,jsonb),public.list_marketing_creative_work_links(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.link_marketing_creative_to_work(uuid,uuid,uuid,text,uuid,jsonb),public.list_marketing_creative_work_links(uuid,uuid) to authenticated;
commit;

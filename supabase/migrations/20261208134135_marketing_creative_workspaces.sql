begin;
set local lock_timeout='5s';
create table private.marketing_creative_conversations (
 id uuid primary key, organization_id uuid not null, project_id uuid not null,
 engagement_id uuid not null, service_id uuid not null, campaign_id uuid,
 actor_id uuid not null references auth.users(id), mode text not null check(mode in ('image','video')),
 title text not null check(length(title) between 1 and 180), source jsonb,
 brief_id uuid not null unique, created_at timestamptz not null default now(),
 unique(id,organization_id)
);
alter table private.marketing_creative_conversations enable row level security;
revoke all on private.marketing_creative_conversations from public,anon,authenticated,service_role;
alter table public.design_creative_briefs add column marketing_conversation_id uuid;
alter table public.design_creative_briefs add constraint design_brief_marketing_conversation_fk
 foreign key(marketing_conversation_id,organization_id) references private.marketing_creative_conversations(id,organization_id);
create unique index design_brief_marketing_conversation_unique on public.design_creative_briefs(marketing_conversation_id) where marketing_conversation_id is not null;
drop index public.uq_design_creative_briefs_official_engagement_scope;
create unique index uq_design_creative_briefs_official_engagement_scope
 on public.design_creative_briefs(organization_id,engagement_id,engagement_service_id)
 where visibility='official' and project_task_id is null and engagement_work_item_id is null and marketing_conversation_id is null;

create function public.create_marketing_creative_conversation(p_org uuid,p_project uuid,p_engagement uuid,p_service uuid,p_campaign uuid,p_request uuid,p_mode text,p_title text,p_source jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.marketing_creative_conversations; brand uuid; brief uuid; job private.design_media_generation_jobs;
begin
 perform private.project_shared_chat_access(p_org,p_project,'branding');
 if auth.uid() is null then raise insufficient_privilege;end if;
 perform 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
 where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active' and o.status='active' and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin','executive') or m.department_id='design') for share of m,o;
 if not found then raise insufficient_privilege;end if;
 select e.brand_id into brand from public.engagements e
 join public.engagement_services s on s.engagement_id=e.id and s.organization_id=e.organization_id
 join public.service_catalog sc on sc.id=s.service_id
 where e.id=p_engagement and e.organization_id=p_org and e.project_id=p_project
 and s.id=p_service and s.status='active' and sc.department_id='design' and sc.is_active;
 if not found or brand is null then raise insufficient_privilege;end if;
 if p_campaign is not null and not exists(select 1 from public.marketing_campaigns where id=p_campaign and organization_id=p_org and engagement_id=p_engagement) then raise insufficient_privilege;end if;
 if p_request is null or p_mode is null or p_mode not in ('image','video') or p_title is null or length(trim(p_title)) not between 1 and 180 then raise exception 'Invalid creative conversation' using errcode='22023';end if;
 if p_source is not null then
  if p_mode<>'video' or jsonb_typeof(p_source) is distinct from 'object' or octet_length(p_source::text)>2000 then raise exception 'Invalid exact image handoff' using errcode='22023';end if;
  select * into job from private.design_media_generation_jobs where id=(p_source->>'job_id')::uuid and organization_id=p_org and actor_id=auth.uid() and status='ready';
  if not found or job.operation_key::text is distinct from p_source->>'operation_key' or job.request->'context' is distinct from jsonb_build_object('kind','engagement','id',p_engagement,'service_id',p_service) then raise insufficient_privilege;end if;
  perform private.require_design_media_history(p_org,auth.uid(),job.request);
  if not exists(select 1 from jsonb_array_elements(job.output_manifest) o where o->>'id'=p_source->>'output_id' and o->>'checksum'=p_source->>'checksum' and o->>'mime_type' in ('image/png','image/jpeg')) then raise exception 'Exact image version is unavailable' using errcode='22023';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into prior from private.marketing_creative_conversations where id=p_request;
 if found then
  if (prior.organization_id,prior.project_id,prior.engagement_id,prior.service_id,prior.campaign_id,prior.actor_id,prior.mode,prior.title,prior.source)
   is distinct from (p_org,p_project,p_engagement,p_service,p_campaign,auth.uid(),p_mode,trim(p_title),p_source) then raise exception 'Request already used for a different conversation' using errcode='22023';end if;
  return to_jsonb(prior);
 end if;
 brief:=gen_random_uuid();
 insert into private.marketing_creative_conversations(id,organization_id,project_id,engagement_id,service_id,campaign_id,actor_id,mode,title,source,brief_id)
 values(p_request,p_org,p_project,p_engagement,p_service,p_campaign,auth.uid(),p_mode,trim(p_title),p_source,brief) returning * into prior;
 insert into public.design_creative_briefs(id,organization_id,engagement_id,brand_id,engagement_service_id,visibility,created_by,updated_by,marketing_conversation_id)
 values(brief,p_org,p_engagement,brand,p_service,'official',auth.uid(),auth.uid(),p_request);
 return to_jsonb(prior);
end;$$;
revoke all on function public.create_marketing_creative_conversation(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon;
grant execute on function public.create_marketing_creative_conversation(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb) to authenticated;

create function public.list_marketing_creative_conversations(p_org uuid,p_project uuid,p_service uuid,p_mode text,p_before timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.project_shared_chat_access(p_org,p_project,'branding');
 if auth.uid() is null or p_mode is null or p_mode not in ('image','video') then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id desc) from
  (select * from private.marketing_creative_conversations where organization_id=p_org and project_id=p_project and service_id=p_service and mode=p_mode and (p_before is null or created_at<p_before) order by created_at desc,id desc limit 50)c),'[]'::jsonb);
end;$$;
revoke all on function public.list_marketing_creative_conversations(uuid,uuid,uuid,text,timestamptz) from public,anon;
grant execute on function public.list_marketing_creative_conversations(uuid,uuid,uuid,text,timestamptz) to authenticated;
commit;

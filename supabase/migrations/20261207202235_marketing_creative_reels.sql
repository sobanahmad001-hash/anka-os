begin;
set local lock_timeout='5s';
alter table private.marketing_creative_compositions drop constraint marketing_creative_compositions_format_check;
alter table private.marketing_creative_compositions add constraint marketing_creative_compositions_format_check check(format in ('still','carousel','gif','video','reel'));
create or replace function public.save_marketing_creative_composition(p_org uuid,p_project uuid,p_engagement uuid,p_service uuid,p_campaign uuid,p_request uuid,p_title text,p_format text,p_frames jsonb,p_delay integer default 1000)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.marketing_creative_compositions; job private.design_media_generation_jobs; frame jsonb; output jsonb; count_frames integer;
begin
 perform private.project_shared_chat_access(p_org,p_project,'branding');
 if auth.uid() is null then raise insufficient_privilege;end if;
 perform 1 from public.marketing_campaigns c join public.engagements e on e.id=c.engagement_id and e.organization_id=c.organization_id
 join public.engagement_services s on s.engagement_id=e.id and s.organization_id=e.organization_id
 join public.service_catalog sc on sc.id=s.service_id
 where c.id=p_campaign and c.organization_id=p_org and e.id=p_engagement and e.project_id=p_project
 and s.id=p_service and s.status='active' and sc.department_id='design' and sc.is_active;
 if not found then raise insufficient_privilege;end if;
 if p_request is null or p_title is null or length(trim(p_title)) not between 1 and 180 or p_format is null or p_format not in ('still','carousel','gif','video','reel') or p_delay is null or p_delay not between 100 and 10000 or jsonb_typeof(p_frames) is distinct from 'array' then raise exception 'Invalid composition' using errcode='22023';end if;
 count_frames:=jsonb_array_length(p_frames);
 if count_frames<1 or count_frames>10 or (p_format in ('carousel','gif') and count_frames<2) or (p_format in ('still','video') and count_frames<>1)
 or (select count(distinct value->>'output_id') from jsonb_array_elements(p_frames))<>count_frames then raise exception 'Distinct ordered originals required' using errcode='22023';end if;
 if p_format='reel' then
  for frame in select value from jsonb_array_elements(p_frames) loop
   if jsonb_typeof(frame->'caption') is distinct from 'string' or length(frame->>'caption')>120
    or coalesce(frame->>'aspect','') not in ('9:16','1:1','16:9') or frame->>'aspect' is distinct from p_frames->0->>'aspect'
    or coalesce(frame->>'fit','') not in ('cover','contain')
    or coalesce(frame->>'duration_ms','') !~ '^[0-9]{4,5}$' or coalesce(frame->>'start_ms','') !~ '^[0-9]{1,6}$'
    or coalesce(frame->>'checksum','') !~ '^[a-f0-9]{64}$' then raise exception 'Invalid reel settings' using errcode='22023';end if;
   if (frame->>'duration_ms')::integer not between 1000 and 10000 or (frame->>'start_ms')::integer not between 0 and 300000 then raise exception 'Invalid reel timing' using errcode='22023';end if;
  end loop;
  if (select sum((value->>'duration_ms')::integer) from jsonb_array_elements(p_frames))>60000 then raise exception 'Reel exceeds 60 seconds' using errcode='22023';end if;
 end if;
 for frame in select value from jsonb_array_elements(p_frames) loop
  select * into job from private.design_media_generation_jobs where id=(frame->>'job_id')::uuid and organization_id=p_org and actor_id=auth.uid() and status='ready';
  if not found or job.request->'context' is distinct from jsonb_build_object('kind','engagement','id',p_engagement,'service_id',p_service) then raise insufficient_privilege;end if;
  perform private.require_design_media_history(p_org,auth.uid(),job.request);
  select value into output from jsonb_array_elements(job.output_manifest) where value->>'id'=frame->>'output_id' and value->>'checksum'=frame->>'checksum';
  if not found or (p_format='video' and coalesce(output->>'mime_type','') not in ('video/mp4','video/quicktime')) or (p_format not in ('video','reel') and coalesce(output->>'mime_type','') not in ('image/png','image/jpeg')) or (p_format='reel' and coalesce(output->>'mime_type','') not in ('image/png','image/jpeg','video/mp4','video/quicktime')) then raise exception 'Original format or checksum changed' using errcode='22023';end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into prior from private.marketing_creative_compositions where id=p_request;
 if found then
  if (prior.organization_id,prior.project_id,prior.engagement_id,prior.service_id,prior.campaign_id,prior.actor_id,prior.title,prior.format,prior.frames,prior.delay_ms) is distinct from (p_org,p_project,p_engagement,p_service,p_campaign,auth.uid(),trim(p_title),p_format,p_frames,p_delay) then raise exception 'Request already used for different composition' using errcode='22023';end if;
  return to_jsonb(prior);
 end if;
 insert into private.marketing_creative_compositions(id,organization_id,project_id,engagement_id,service_id,campaign_id,actor_id,title,format,frames,delay_ms)
 values(p_request,p_org,p_project,p_engagement,p_service,p_campaign,auth.uid(),trim(p_title),p_format,p_frames,p_delay) returning * into prior;
 return to_jsonb(prior);
end;$$;

commit;

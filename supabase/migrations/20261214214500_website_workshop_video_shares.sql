begin;
set local lock_timeout='5s';
-- The creator explicitly shares one retained Marketing original with one website page.
create table private.website_workshop_video_shares(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null,project_id uuid not null,page_id uuid not null,
 job_id uuid not null references private.design_media_generation_jobs(id),actor_id uuid not null references auth.users(id),
 output_id text not null,checksum text not null check(checksum~'^[a-f0-9]{64}$'),name text not null,created_at timestamptz not null default now(),
 foreign key(project_id,organization_id) references public.projects(id,organization_id),unique(project_id,page_id,job_id,output_id,checksum)
);
alter table private.website_workshop_video_shares enable row level security;
revoke all on private.website_workshop_video_shares from public,anon,authenticated,service_role;
create function private.website_workshop_video_outputs(o uuid,p uuid)
returns table(job_id uuid,actor_id uuid,request jsonb,output jsonb,created_at timestamptz) language sql stable set search_path='' as $$
 select j.id,j.actor_id,j.request,f.value,j.created_at from private.design_media_generation_jobs j
 join public.engagements e on e.id::text=j.request#>>'{context,id}' and e.project_id=p and e.organization_id=o
 join public.engagement_services s on s.id::text=j.request#>>'{context,service_id}' and s.engagement_id=e.id and s.organization_id=o
 join public.service_catalog sc on sc.id=s.service_id and sc.department_id='design' and sc.is_active
 cross join lateral jsonb_array_elements(j.output_manifest) f
 where j.organization_id=o and j.status='ready' and s.status='active' and j.request#>>'{context,kind}'='engagement'
 and f.value->>'mime_type'='video/mp4' and f.value->>'bucket'='design-generated-video' and f.value->>'extension'='mp4'
 and (f.value->>'byte_length')::bigint between 24 and 10485760 and f.value->>'checksum'~'^[a-f0-9]{64}$'
 and f.value->>'path' like o::text||'/private/'||j.actor_id::text||'/media/'||j.id::text||'/%';
$$;
create function public.website_workshop_videos(p_org uuid,p_project uuid,p_page uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.n1c_require_scope(p_org,p_project,auth.uid());
 perform private.website_read_authorized(p_org,p_project);
 if not exists(select from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text) then raise insufficient_privilege;end if;
 return (select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from (
 select v.job_id,v.output->>'id' as output_id,v.output->>'checksum' as checksum, v.output->>'byte_length' as byte_size,
 'video/mp4' as mime_type,s.id as version_id,coalesce(s.name,'Workshop clip · '||split_part(v.job_id::text,'-',1)||' · '||split_part(v.output->>'id',':',2)) as name,v.created_at
 from private.website_workshop_video_outputs(p_org,p_project) v left join private.website_workshop_video_shares s on s.organization_id=p_org and s.project_id=p_project and s.page_id=p_page and s.job_id=v.job_id and s.output_id=v.output->>'id' and s.checksum=v.output->>'checksum'
 where s.id is not null or v.actor_id=auth.uid() order by (s.id is not null) desc,v.created_at desc,v.output->>'id' limit 100)t);
end;$$;
create function public.share_website_workshop_video(p_org uuid,p_project uuid,p_page uuid,p_job uuid,p_output text,p_checksum text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v record; shared uuid;
begin
 perform private.n1c_require_scope(p_org,p_project,auth.uid());
 perform private.website_read_authorized(p_org,p_project);
 if not exists(select from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text) then raise insufficient_privilege;end if;
 select * into strict v from private.website_workshop_video_outputs(p_org,p_project) where job_id=p_job and actor_id=auth.uid() and output->>'id'=p_output and output->>'checksum'=p_checksum;
 perform private.require_design_media_history(p_org,auth.uid(),v.request);
 insert into private.website_workshop_video_shares(organization_id,project_id,page_id,job_id,actor_id,output_id,checksum,name)
 values(p_org,p_project,p_page,p_job,auth.uid(),p_output,p_checksum,'Workshop clip · '||split_part(p_job::text,'-',1)||' · '||split_part(p_output,':',2))
 on conflict(project_id,page_id,job_id,output_id,checksum) do nothing;
 select id into strict shared from private.website_workshop_video_shares where project_id=p_project and page_id=p_page and job_id=p_job and output_id=p_output and checksum=p_checksum;
 return shared;
end;$$;
create function public.website_workshop_video_descriptor(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare descriptor jsonb;
begin
 perform private.n1c_require_scope(p_org,p_project,auth.uid());
 perform private.website_read_authorized(p_org,p_project);
 if not exists(select from private.website_inventory_rows(p_org,p_project) x where x->>'id'=p_page::text) then raise insufficient_privilege;end if;
 select v.output||jsonb_build_object('version_id',s.id,'name',s.name,'page_id',p_page) into strict descriptor from private.website_workshop_video_shares s
 join private.website_workshop_video_outputs(p_org,p_project) v on v.job_id=s.job_id and v.actor_id=s.actor_id and v.output->>'id'=s.output_id and v.output->>'checksum'=s.checksum
 where s.organization_id=p_org and s.project_id=p_project and s.page_id=p_page and s.id=p_version;
 return descriptor;
end;$$;
revoke all on function private.website_workshop_video_outputs(uuid,uuid),public.website_workshop_videos(uuid,uuid,uuid),public.share_website_workshop_video(uuid,uuid,uuid,uuid,text,text),public.website_workshop_video_descriptor(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.website_workshop_videos(uuid,uuid,uuid),public.share_website_workshop_video(uuid,uuid,uuid,uuid,text,text),public.website_workshop_video_descriptor(uuid,uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

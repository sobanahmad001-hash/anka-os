begin;
set local lock_timeout='5s';

create table private.website_design_image_placements (
 organization_id uuid not null,
 project_id uuid not null,
 page_id uuid not null,
 reply_id uuid not null references private.project_shared_chat_messages(id),
 payload_checksum text not null check(payload_checksum ~ '^[0-9a-f]{64}$'),
 media_key text not null,
 output_id text not null,
 checksum text not null check(checksum ~ '^[0-9a-f]{64}$'),
 alt_text text not null check(length(trim(alt_text)) between 1 and 300),
 primary key (reply_id, media_key),
 foreign key (organization_id,output_id) references private.moodboard_image_owner_approvals(organization_id,output_id),
 foreign key (project_id,organization_id) references public.projects(id,organization_id)
);
alter table private.website_design_image_placements enable row level security;
revoke all on private.website_design_image_placements from public,anon,authenticated,service_role;

create function public.website_design_image_placements(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare source jsonb; result jsonb;
begin
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 if source#>>'{design,payload_checksum}' is distinct from p_checksum then raise exception 'Reopen the saved page design'; end if;
 with eligible as (
  select s.output_id,s.checksum,s.source_card_id,a.approved_at,j.created_at
  from private.moodboard_image_outputs s
  join private.moodboard_image_owner_approvals a using(organization_id,output_id,checksum)
  join private.design_media_generation_jobs j on j.id=s.job_id and j.organization_id=s.organization_id and j.actor_id=auth.uid() and j.status='ready'
  join public.work_items w on w.id=s.source_card_id and w.project_id=p_project and w.organization_id=p_org and w.deleted_at is null
  where s.project_id=p_project and s.organization_id=p_org and s.recorded_by=auth.uid()
 )
 select jsonb_build_object('options',coalesce((select jsonb_agg(to_jsonb(e) order by created_at desc,output_id) from eligible e),'[]'::jsonb),
  'placements',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('media_key',w.media_key,'alt_text',w.alt_text) order by w.media_key)
    from private.website_design_image_placements w join eligible e using(output_id,checksum)
    where w.project_id=p_project and w.organization_id=p_org and w.page_id=p_page and w.reply_id=p_reply and w.payload_checksum=p_checksum),'[]'::jsonb))
 into result;
 return result;
end;$$;

create function public.save_website_design_image_placement(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text,
 p_media_key text,p_output text,p_output_checksum text,p_alt text,p_previous jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source jsonb; binding jsonb; choice jsonb; prev jsonb; target uuid;
begin
 perform private.website_write_authorized(p_org,p_project);
 if not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege;end if;
 source:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 if not exists(select from jsonb_array_elements(source#>'{design,proposal,media}') m where m->>'key'=p_media_key and m->>'kind'='photo_placement')
 or not exists(select from jsonb_array_elements(source#>'{design,proposal,layout,sections}') s where s->>'media_key'=p_media_key)
 or coalesce(length(trim(p_alt)),0) not between 1 and 300 then raise exception 'Choose a saved photo placement and describe this image';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_reply::text||':'||p_media_key,0));
 binding:=public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
 select x into strict choice from jsonb_array_elements(binding->'options') x where x->>'output_id'=p_output and x->>'checksum'=p_output_checksum;
 select jsonb_build_object('output_id',w.output_id,'checksum',w.checksum,'alt_text',w.alt_text) into prev
 from private.website_design_image_placements w where w.reply_id=p_reply and w.media_key=p_media_key for update;
 if prev=jsonb_build_object('output_id',p_output,'checksum',p_output_checksum,'alt_text',trim(p_alt)) then return binding;end if;
 if prev is distinct from p_previous then raise exception 'The image placement changed. Reload before replacing it.';end if;
 target:=(source#>>'{design,scope,work_item_id}')::uuid;
 perform private.moodboard_image_command(p_org,p_project,target,'reuse',null,p_output,p_output_checksum);
 insert into private.website_design_image_placements(organization_id,project_id,page_id,reply_id,payload_checksum,media_key,output_id,checksum,alt_text)
 values(p_org,p_project,p_page,p_reply,p_checksum,p_media_key,p_output,p_output_checksum,trim(p_alt))
 on conflict(reply_id,media_key) do update set output_id=excluded.output_id,checksum=excluded.checksum,alt_text=excluded.alt_text;
 return public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
end;$$;
revoke all on function public.website_design_image_placements(uuid,uuid,uuid,uuid,text),public.save_website_design_image_placement(uuid,uuid,uuid,uuid,text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.website_design_image_placements(uuid,uuid,uuid,uuid,text),public.save_website_design_image_placement(uuid,uuid,uuid,uuid,text,text,text,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

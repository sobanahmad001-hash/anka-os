begin;
set local lock_timeout='5s';

alter table private.website_design_image_placements alter column output_id drop not null;
alter table private.website_design_image_placements add column site_media jsonb;
alter table private.website_design_image_placements add constraint exact_image_source check(
 (output_id is not null and site_media is null) or (output_id is null and jsonb_typeof(site_media)='object' and site_media is not null)
);

create function public.website_design_media_library_scope(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;t private.hybrid_wordpress_draft_targets;
begin
 s:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 if s#>>'{design,payload_checksum}' is distinct from p_checksum or not exists(select from public.projects where id=p_project and organization_id=p_org and owner_id=auth.uid() and archived_at is null) then raise insufficient_privilege;end if;
 select * into strict t from private.hybrid_wordpress_draft_targets x where x.project_id=p_project and x.organization_id=p_org
 and x.user_id=auth.uid() and x.card_kind='engagement_work_item' and x.card_id::text=s#>>'{design,scope,work_item_id}'
 and x.revoked_at is null and x.verified_at<=now() and x.verified_at>now()-interval '7 days'
 and exists(select from public.organization_memberships m where m.organization_id=p_org and m.user_id=x.verified_by and m.status='active' and m.member_kind='team' and m.role in('system_owner','operations_admin'));
 return jsonb_build_object('site_id',t.site_id,'origin',t.base_url,'card_id',t.card_id);
end;$$;

-- Retain the preceding generated-original catalog and its actor visibility.
alter function public.website_design_image_placements(uuid,uuid,uuid,uuid,text) rename to website_design_generated_image_placements;
revoke all on function public.website_design_generated_image_placements(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
create function public.website_design_image_placements(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;photos jsonb;
begin
 r:=public.website_design_generated_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
 select coalesce(jsonb_agg(site_media||jsonb_build_object('output_id','wordpress:'||(site_media->>'site_id')||':'||(site_media->>'attachment_id'),'source_kind','wordpress','media_key',media_key,'checksum',checksum,'alt_text',alt_text) order by media_key),'[]'::jsonb) into photos
 from private.website_design_image_placements where organization_id=p_org and project_id=p_project and page_id=p_page and reply_id=p_reply and payload_checksum=p_checksum and site_media is not null;
 return jsonb_set(r,'{placements}',(select coalesce(jsonb_agg(item order by (item->>'media_key') collate "C"),'[]'::jsonb) from jsonb_array_elements((r->'placements')||photos) item));
end;$$;

create or replace function public.save_website_design_image_placement(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text,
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
 select jsonb_build_object('output_id',coalesce(w.output_id,'wordpress:'||(w.site_media->>'site_id')||':'||(w.site_media->>'attachment_id')),'checksum',w.checksum,'alt_text',w.alt_text) into prev
 from private.website_design_image_placements w where w.reply_id=p_reply and w.media_key=p_media_key for update;
 if prev=jsonb_build_object('output_id',p_output,'checksum',p_output_checksum,'alt_text',trim(p_alt)) then return binding;end if;
 if prev is distinct from p_previous then raise exception 'The image placement changed. Reload before replacing it.';end if;
 target:=(source#>>'{design,scope,work_item_id}')::uuid;
 perform private.moodboard_image_command(p_org,p_project,target,'reuse',null,p_output,p_output_checksum);
 insert into private.website_design_image_placements(organization_id,project_id,page_id,reply_id,payload_checksum,media_key,output_id,checksum,alt_text)
 values(p_org,p_project,p_page,p_reply,p_checksum,p_media_key,p_output,p_output_checksum,trim(p_alt))
 on conflict(reply_id,media_key) do update set site_media=null,output_id=excluded.output_id,checksum=excluded.checksum,alt_text=excluded.alt_text;
 return public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
end;$$;

create function public.save_website_design_site_image(p_org uuid,p_project uuid,p_page uuid,p_reply uuid,p_checksum text,p_media_key text,p_image jsonb,p_alt text,p_previous jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;target jsonb;before jsonb;previous jsonb;
begin
 perform private.website_write_authorized(p_org,p_project);
 target:=public.website_design_media_library_scope(p_org,p_project,p_page,p_reply,p_checksum);
 s:=private.website_design_draft_source(p_org,p_project,p_page,p_reply);
 if not exists(select from jsonb_array_elements(s#>'{design,proposal,media}') m where m->>'key'=p_media_key and m->>'kind'='photo_placement')
 or not exists(select from jsonb_array_elements(s#>'{design,proposal,layout,sections}') m where m->>'media_key'=p_media_key)
 or coalesce(length(trim(p_alt)),0) not between 1 and 300 then raise exception 'Choose a saved photo placement and descriptive alternative';end if;
 if jsonb_typeof(p_image) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_image) k)
 is distinct from array['attachment_id','byte_length','checksum','mime_type','origin','site_id','url']::text[]
 or jsonb_typeof(p_image->'attachment_id') is distinct from 'number' or jsonb_typeof(p_image->'byte_length') is distinct from 'number'
 or p_image->>'site_id' is distinct from target->>'site_id' or p_image->>'origin' is distinct from target->>'origin'
 or coalesce(p_image->>'url','') not like (target->>'origin')||'/%' or coalesce(p_image->>'checksum','') !~ '^[a-f0-9]{64}$'
 or coalesce(p_image->>'mime_type','') not in('image/png','image/jpeg') or coalesce(p_image->>'attachment_id','') !~ '^[1-9][0-9]{0,14}$'
 or coalesce(p_image->>'byte_length','') !~ '^[1-9][0-9]{0,7}$' or (p_image->>'byte_length')::int>12582912 then raise exception 'Exact site image selection required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_reply::text||':'||p_media_key,0));
 before:=public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
 select jsonb_build_object('output_id',coalesce(w.output_id,'wordpress:'||(w.site_media->>'site_id')||':'||(w.site_media->>'attachment_id')),'checksum',w.checksum,'alt_text',w.alt_text) into previous from private.website_design_image_placements w where w.reply_id=p_reply and w.media_key=p_media_key for update;
 if exists(select from private.website_design_image_placements w where w.reply_id=p_reply and w.media_key=p_media_key and w.site_media=p_image and w.alt_text=trim(p_alt)) then return before;end if;
 if previous is distinct from p_previous then raise exception 'Image changed; reopen before replacement';end if;
 insert into private.website_design_image_placements(organization_id,project_id,page_id,reply_id,payload_checksum,media_key,site_media,checksum,alt_text)
 values(p_org,p_project,p_page,p_reply,p_checksum,p_media_key,p_image,p_image->>'checksum',trim(p_alt))
 on conflict (reply_id,media_key) do update set output_id=null,site_media=excluded.site_media,checksum=excluded.checksum,alt_text=excluded.alt_text;
 return public.website_design_image_placements(p_org,p_project,p_page,p_reply,p_checksum);
end;$$;
revoke all on function public.website_design_media_library_scope(uuid,uuid,uuid,uuid,text),public.website_design_image_placements(uuid,uuid,uuid,uuid,text),public.save_website_design_site_image(uuid,uuid,uuid,uuid,text,text,jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.website_design_media_library_scope(uuid,uuid,uuid,uuid,text),public.website_design_image_placements(uuid,uuid,uuid,uuid,text),public.save_website_design_site_image(uuid,uuid,uuid,uuid,text,text,jsonb,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

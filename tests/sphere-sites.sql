-- Disposable combined team fixture. Never run against production.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider,updated_at)
 values(md5('wp')::uuid,md5('org')::uuid,'verified','wordpress',now());
insert into private.website_publication_targets(id,organization_id,project_id,connection_id,connection_revision,base_url,version_number)
 values(md5('target')::uuid,md5('org')::uuid,md5('Joined')::uuid,md5('wp')::uuid,now(),'https://pilot.test',1);
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('title',s,'id',md5(s)::uuid,'url','https://pilot.test/'||s,'path','/'||s)
 from unnest(array['page','service2','story','archive']) s
$$;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
do $$
declare p uuid:=md5('Joined')::uuid; first uuid:=md5('page')::uuid; t uuid:=md5('target')::uuid;
 source_ uuid:=gen_random_uuid(); qa_ uuid:=gen_random_uuid(); theme_ uuid; family_ uuid; old_theme uuid;
 image_id uuid:=gen_random_uuid(); dv uuid:=gen_random_uuid();
 request_ uuid; result_ jsonb; scope_ jsonb; args jsonb; body_ text; pg uuid; v uuid; n text; fam text;
 prefs jsonb:='{"brand":"Pilot","accent":"#152483","font":"sans","nav":"/contact/","footer":"Shared footer"}';
begin
 insert into private.website_design_publication_sources(id,organization_id,project_id,page_id,target_id,proof)
 values(source_,md5('org')::uuid,p,first,t,'{}');
 insert into private.website_design_publication_qa(id,source_id) values(qa_,source_);
 insert into private.website_design_publication_approvals(id,qa_id) values(gen_random_uuid(),qa_);
 update private.project_work_briefs set detail='{"needs_design":false}',approved_by=auth.uid(),approved_version=version_id,
  copy_approved_version=version_id,ready=true where project_id=p and source_id=first;
 insert into public.files(id,organization_id,project_id,uploaded_by,storage_bucket,storage_path,checksum,file_name,mime_type,size_bytes)
  values(image_id,md5('org')::uuid,p,auth.uid(),'work-card-files','fixture/original.png',repeat('a',64),'original.png','image/png',1250);
 insert into public.deliverable_versions(id,organization_id,project_id,version_number,created_by,review_status,file_id,client_approval_required)
  values(dv,md5('org')::uuid,p,1,md5('designer')::uuid,'client_approved',image_id,true);
 update private.project_work_briefs set approved_design_version=dv where project_id=p and source_id=first;
 foreach n in array array['service2','story','archive'] loop
   pg:=md5(n)::uuid;v:=gen_random_uuid();
   insert into private.work_content_versions(id,project_id,document_id,version,title,body,author)
    values(v,p,v,1,n,'Body of '||n,md5('writer')::uuid);
   insert into private.project_work_briefs(project_id,source_kind,source_id,version_id,approved_version,copy_approved_version,approved_by,ready,detail)
    values(p,'page',pg,v,v,v,auth.uid(),true,'{"needs_design":false,"cta":"Contact"}');
 end loop;
 result_:=public.sphere_site_library(p);
 if jsonb_array_length(result_->'pages')<>4 then raise exception 'Missing website inventory';end if;
 scope_:=jsonb_build_object('page',first,'target',t,'confirmed',true,'affected','[]'::jsonb,'package',private.sphere_release_context(p,'page',first)->>'package');
 foreach fam in array array['theme','service','article','archive'] loop
  request_:=gen_random_uuid();
  args:=scope_||jsonb_build_object('family',fam,'request',request_,'settings',case when fam='theme' then prefs else '{"width":"wide","align":"left","style":"plain"}'::jsonb end);
  perform public.sphere_site_library(p,'approve',args);
  if public.sphere_site_library(p,'approve',args)->>'replay'<>'true' then raise exception 'Replay lost';end if;
  if fam='theme' then theme_:=request_;continue;end if;
  family_:=request_;
  n:=case fam when 'service' then 'service2' when 'article' then 'story' else 'archive' end;
  pg:=md5(n)::uuid;
  result_:=private.sphere_release_context(p,'page',pg);
  args:=jsonb_build_object('page',pg,'target',t,'copy',result_->>'copy','package',result_->>'package','family',fam,'layout',family_,
    'theme',theme_,'request',gen_random_uuid(),'options','{"author":"3","categories":"4,6","tags":"9"}'::jsonb);
  if fam='article' then args:=args||jsonb_build_object('original',image_id);end if;
  perform public.sphere_site_library(p,'bind',args);
  args:=args||jsonb_build_object('binding',args->>'request','package',private.sphere_release_context(p,'page',pg)->>'package');
  result_:=public.sphere_site_library(p,'package',args);
  if result_->>'type' is distinct from (case when fam='article' then 'post' else 'page' end) or result_->>'body'<>'Body of '||n
    then raise exception 'Wrong export %',result_;end if;
  if fam='article' then
   if result_#>>'{media,digest}' is distinct from repeat('a',64) then raise exception 'Original checksum lost';end if;
   update public.files set archived_at=now() where id=image_id;
   if private.sphere_release_context(p,'page',pg)#>>'{site,current}' is distinct from 'false' then raise exception 'Archived media retained approval';end if;
   update public.files set archived_at=null where id=image_id;
  end if;
  if fam='service' then
   v:=gen_random_uuid();
   insert into private.work_content_versions(id,project_id,document_id,version,title,body,author)
    values(v,p,v,2,n,'Updated body',md5('writer')::uuid);
   update private.project_work_briefs set version_id=v,approved_version=v,copy_approved_version=v where project_id=p and source_id=pg;
   begin perform public.sphere_site_library(p,'package',args);raise exception 'Stale export';exception when serialization_failure then null;end;
   args:=args||jsonb_build_object('request',gen_random_uuid(),'previous',args->>'binding','copy',v,'package',private.sphere_release_context(p,'page',pg)->>'package');
   if public.sphere_site_library(p,'bind',args)->>'reused' is distinct from 'true' then raise exception 'Content-only update lost pattern';end if;
  end if;
 end loop;
 old_theme:=theme_;theme_:=gen_random_uuid();
 args:=scope_||jsonb_build_object('request',theme_,'previous',old_theme,'family','theme','settings',prefs||'{"accent":"#005533"}');
 begin perform public.sphere_site_library(p,'approve',args);raise exception 'Bypassed impact';
 exception when raise_exception then if sqlerrm not like 'Review the current affected%' then raise;end if;end;
 args:=args||jsonb_build_object('affected',(select jsonb_agg(page_id order by page_id) from private.sphere_bound_pages where project_id=p));
 perform public.sphere_site_library(p,'approve',args);
 if private.sphere_release_context(p,'page',pg)#>>'{site,current}' is distinct from 'false' then raise exception 'Stale binding marked current';end if;
 perform public.sphere_site_library(p,'rollback',args||jsonb_build_object('request',gen_random_uuid(),'previous',theme_,'restore',old_theme));
 if not exists(select from private.sphere_site_layouts where project_id=p and family='theme' and revision=3 and restores=old_theme and settings=prefs)
   then raise exception 'Rollback failed';end if;
 begin perform public.sphere_site_library(md5('Future')::uuid);raise exception 'Cross-project access';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',md5('both')::uuid::text,true);
 begin perform public.sphere_site_library(p);raise exception 'Writer changed themes';exception when insufficient_privilege then null;end;
end;$$;

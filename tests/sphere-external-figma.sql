-- The original design predates the team's Work handoff. Record it under the
-- owner's own identity without altering the source or inventing its author.
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
update auth.users set raw_app_meta_data='{}' where id=md5('mm_owner')::uuid;
create table private.work_figma_files(project_id uuid primary key,connection_id uuid,file_key text,revision bigint);
create table private.website_page_work_links(project_id uuid,page_id uuid,kind text,work_id uuid);
create table private.fixture_figma_choices(connection_id uuid,file_key text);
insert into private.work_figma_files values(md5('Joined')::uuid,md5('Figma connection')::uuid,'Original',1);
insert into private.fixture_figma_choices values(md5('Figma connection')::uuid,'Original');
insert into private.website_page_work_links values(md5('Joined')::uuid,md5('page')::uuid,'engagement_work_item',md5('web-work')::uuid);
create function private.work_figma_choices(uuid,uuid) returns table(id uuid,name text,file_key text) language sql stable as $$
 select connection_id,'Design',file_key from private.fixture_figma_choices where $1=md5('org')::uuid and $2=md5('Joined')::uuid
$$;
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql stable as $$
 select jsonb_build_object('title','Homepage','id',md5('page')::uuid,'revision',1,'url','https://pilot.test/','path','/')
 where $1=md5('org')::uuid and $2=md5('Joined')::uuid
$$;
-- Production's bound-source verifier locks the project and membership.
-- Make that lock real in this otherwise lightweight governed Work fixture.
alter function private.website_figma_bound_source(uuid,uuid,uuid,uuid) rename to fixture_current_bound_source;
create function private.website_figma_bound_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
 returns jsonb language plpgsql as $$begin
 perform 1 from public.projects where id=p_project and organization_id=p_org for share;
 return private.fixture_current_bound_source(p_org,p_project,p_page,p_version);
end;$$;
do $test$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('page')::uuid; o uuid:=md5('org')::uuid;
 actor uuid:=auth.uid(); copy uuid:=gen_random_uuid(); orig uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 v uuid; prior uuid; a uuid; task uuid; original_assignment uuid; b private.project_work_briefs; source jsonb; att jsonb;
 frame jsonb:='{"kind":"group","children":[{"kind":"paragraph","text":"Original page."}]}';
begin
 select task_id into task from private.design_assignment_sources where project_id=p and source_id=c;
 delete from private.design_assignment_sources where project_id=p and source_id=c;
 alter table private.project_shared_chat_messages disable trigger check_team_figma_insert;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,role,author_id,evidence)
 values(orig,o,p,'website','user',actor,jsonb_build_object('action','website_figma_build','page_id',c,'checksum',repeat('c',64),
 'page_revision',1,'page_url','https://pilot.test/','binding_revision',1,'connection_id',md5('Figma connection')::uuid,'work_item_id',md5('web-work')::uuid,'build',
 jsonb_build_object('executable',true,'source','{"file_key":"Original","desktop_id":"1:3","mobile_id":"1:4","file_version":"123"}'::jsonb,
 'frames',jsonb_build_object('desktop',frame,'mobile',frame))));
 alter table private.project_shared_chat_messages enable trigger check_team_figma_insert;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,role,author_id,evidence)
 values(gen_random_uuid(),o,p,'website','user',actor,jsonb_build_object('action','website_figma_build_approval','page_id',c,'version_id',orig,'checksum',repeat('c',64)));
 prior:=(public.project_role_work(p,'read','page',c)->>'version')::uuid;
 perform public.project_role_work(p,'submit','page',c,copy,prior,'{"copy":"Original page.","needs_design":true,"instructions":"Use the stored Figma layouts."}');
 begin perform public.page_figma_reference(p,c,orig);raise exception 'Unapproved copy allowed';exception when others then if sqlerrm='Unapproved copy allowed' then raise;end if;end;
 perform public.project_role_work(p,'approve_copy','page',c,gen_random_uuid(),copy);
 begin
  perform set_config('transaction_read_only','on',true);
  if current_setting('transaction_read_only')<>'on' then raise exception 'Missing read-only transaction';end if;
  begin perform private.website_figma_bound_source(o,p,c,orig);raise exception 'Expected historical lock failure';
   exception when read_only_sql_transaction then null;end;
  source:=public.page_figma_reference(p,c,orig);
  raise sqlstate 'ZX002';
 exception when sqlstate 'ZX002' then null;end;
 if current_setting('transaction_read_only')<>'off' then raise exception 'Mutation fixture requires read/write';end if;
 if source->'saved_desktop' is distinct from '["Original page."]' or source->>'file' is distinct from 'Original' then raise exception 'Incomplete reference %',source;end if;
 begin
  update private.work_figma_files set revision=2;
  perform public.page_figma_reference(p,c,orig);raise exception 'Changed binding allowed';
 exception when insufficient_privilege then null;end;
 begin
  delete from private.fixture_figma_choices;
  perform public.page_figma_reference(p,c,orig);raise exception 'Revoked file allowed';
 exception when insufficient_privilege then null;end;
 begin
  delete from private.website_page_work_links;
  perform public.page_figma_reference(p,c,orig);raise exception 'Missing Work link allowed';
 exception when insufficient_privilege then null;end;
 begin
  update private.project_shared_chat_messages set evidence=evidence||'{"page_revision":2}' where id=orig;
  perform public.page_figma_reference(p,c,orig);raise exception 'Changed page revision allowed';
 exception when insufficient_privilege then null;end;
 begin
  update private.project_shared_chat_messages set evidence=evidence||'{"page_url":"https://elsewhere.test/"}' where id=orig;
  perform public.page_figma_reference(p,c,orig);raise exception 'Different page URL allowed';
 exception when insufficient_privilege then null;end;
 att:=jsonb_build_object('mode','saved','file','Original','desktop','1:3','mobile','1:4','version','123','checksum',repeat('c',64),
  'copy_checksum',encode(sha256(convert_to('Original page.','UTF8')),'hex'),'desktop_checksum',repeat('d',64),'mobile_checksum',repeat('e',64));
 begin perform public.attest_page_figma_reference(p,c,copy,orig,actor,req,att);raise exception 'Forged reference';exception when insufficient_privilege then null;end;
 perform set_config('fixture.role','service_role',true);
 perform public.attest_page_figma_reference(p,c,copy,orig,actor,req,att);
 perform set_config('fixture.role','authenticated',true);
 -- Model the assigned Home case in a subtransaction; About then exercises
 -- the independent path where no task has ever been created.
 begin
   original_assignment:=md5('designer')::uuid;
   alter table public.tasks disable trigger zz_n1c_assignment_guard;
   insert into public.tasks(project_id,organization_id,user_id,created_by,assigned_to,department_id,title,status)
   values(p,o,actor,actor,original_assignment,'design','Previously assigned page','ready') returning id into task;
   alter table public.tasks enable trigger zz_n1c_assignment_guard;
   insert into private.design_assignment_sources values(p,'page',c,task);
   v:=public.record_page_figma_design(p,c,req,false);
   if not exists(select from private.design_card_versions cv join public.tasks t on t.id=cv.card_id
     where cv.version_id=v and cv.card_id=task and t.assigned_to=original_assignment)
     then raise exception 'Existing designer attribution changed';end if;
   raise sqlstate 'ZX001';
 exception when sqlstate 'ZX001' then null;end;
 v:=public.record_page_figma_design(p,c,req,true);
 if public.record_page_figma_design(p,c,req,true) is distinct from v then raise exception 'Retry changed version';end if;
 if (select review_status from public.deliverable_versions where id=v) is distinct from 'ready_for_internal_review'
 or not (select client_approval_required from public.deliverable_versions where id=v) then raise exception 'Submission skipped internal or client review';end if;
 if not exists(select from private.design_assignment_sources s join public.tasks t on t.id=s.task_id where s.source_id=c and t.assigned_to is null) then raise exception 'Invented an assignee';end if;
 if not private.external_page_design_owner(v,actor) or private.external_page_design_owner(gen_random_uuid(),actor) then raise exception 'Owner scope';end if;
 perform public.project_role_work(p,'review','page',c,gen_random_uuid(),copy,jsonb_build_object('design_version',v,'reason','Checked the current desktop and mobile frames.'));
 select * into b from private.project_work_briefs where project_id=p and source_id=c;
 source:=private.team_figma_selection(b);
 if source->>'status' is distinct from 'approved' or source->>'version_id' is distinct from v::text then raise exception 'Work review did not bind frames: %',source;end if;
 if exists(select from public.approvals where deliverable_version_id=v and approval_type='client') then raise exception 'Forged client review';end if;
 source:=(source-'status'-'version_id')||jsonb_build_object('file_version','123','content',jsonb_build_object('version_id',copy,'design_version_id',v,'checksum',att->>'copy_checksum'));
 perform private.verify_team_figma_source(p,c,source);
 begin perform private.verify_team_figma_source(p,c,source||'{"file_version":"124"}');raise exception 'Moved source accepted';exception when others then if sqlerrm='Moved source accepted' then raise;end if;end;
 perform set_config('fixture.uid',md5('mm_staff')::uuid::text,true);
 begin perform public.page_figma_reference(p,c,orig);raise exception 'Other actor allowed';exception when insufficient_privilege then null;end;
end;$test$;

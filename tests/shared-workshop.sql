-- Reuse the fixture in which the designer still belongs to the project
-- but no longer owns the linked task. The preceding tests left a private
-- document and a shared file in the same project.
update public.projects set name='HomeSentra' where id=md5('Joined')::uuid;
update public.tasks set assigned_to=null where id=md5('creative')::uuid;
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by) values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id) values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into public.integration_connections(id,organization_id,status,provider) values(md5('frame')::uuid,md5('org')::uuid,'verified','figma');
insert into private.work_figma_files values(md5('Joined')::uuid,md5('frame')::uuid,'test',1);
insert into private.delivery_sources values(md5('Joined')::uuid,1,'test','2','{"frames":[{"kind":"website","id":"1:1"},{"kind":"website","id":"2:2"}]}',now(),
 jsonb_build_object(md5('page')::uuid::text,jsonb_build_object('version','2','desktop','1:1','mobile','2:2')));
insert into private.delivery_brand values(md5('Joined')::uuid,1,'test','2','[]','HomeSentra brand',1,null);
select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; id uuid:=gen_random_uuid();
 args jsonb:=jsonb_build_object('id',id,'body','Please check the mobile heading','mention',md5('designer')::uuid);
 result jsonb;
begin
 perform set_config('request.path','/rpc/team_work_collaboration',true);perform public.hybrid_oauth_api_guard();
 if not exists(select from storage.objects where name=current_setting('fixture.path')) then raise exception 'Submitted artwork missing';end if;
 perform public.team_work_collaboration(p,'page',s,'post',args);
 perform public.team_work_collaboration(p,'page',s,'post',args);
 perform set_config('fixture.uid',md5('designer')::uuid::text,true);
 result:=public.team_work_collaboration(p,'library',p,'library');
 if result::text like '%Private.pdf%' or result::text like '%private notes%' or result::text not like '%Draft.png%'
    or result#>>'{brand,guide}' is distinct from 'HomeSentra brand' then raise exception 'Library scope or privacy failed %',result; end if;
 result:=public.team_work_collaboration(p,'page',s,'library');
 if result#>>'{items,0,frames,status}' is distinct from 'confirmed' or result#>>'{items,0,mentions}' is distinct from '1' then raise exception 'Missing selected pair or mention %',result; end if;
 if (select count(*) from storage.objects where bucket_id='sphere-workshop-files')<>1 then raise exception 'Private file or missing shared attachment'; end if;
 result:=public.team_work_collaboration(p,'page',s);
 if result#>>'{thread,-1,id}' is distinct from id::text or result->'questions'<>'[]'::jsonb then raise exception 'Missing thread or private AI exposed';end if;
 perform public.team_work_collaboration(p,'page',s,'seen',jsonb_build_object('id',id));
 perform public.team_work_collaboration(p,'page',s,'post',jsonb_build_object('id',gen_random_uuid(),'reply_to',id,'body','Shorten to one line'));
 begin perform public.team_work_collaboration(md5('Future')::uuid,'library',md5('Future')::uuid,'library');raise exception 'Outside project';exception when insufficient_privilege then null;end;
 begin perform public.team_work_collaboration(p,'page',gen_random_uuid(),'library');raise exception 'Forged source';exception when insufficient_privilege then null;end;
 begin perform public.design_card_workspace(p,'project_task',current_setting('fixture.source_task')::uuid);raise exception 'Designer received edit authority';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
 if public.team_work_collaboration(p,'page',s)#>>'{thread,-1,body}' is distinct from 'Shorten to one line' then raise exception 'Manager lost discussion';end if;
end;$$;
reset role;
update private.delivery_sources set file_version='3';
update private.project_work_briefs set ready=false where project_id=md5('Joined')::uuid and source_id=md5('page')::uuid;
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$declare result jsonb:=public.team_work_collaboration(md5('Joined')::uuid,'page',md5('page')::uuid,'library');
begin
 if result#>>'{items,0,frames,status}' is distinct from 'unmatched' or result#>>'{brand,stale}' is distinct from 'true'
   or result#>'{items,0,copy}' is not null then raise exception 'Draft or stale reference became approved';end if;
end;$$;
reset role;
delete from private.project_design_queue_members where user_id=md5('designer')::uuid;
set local role anka_design_only;
do $$begin
 if exists(select from storage.objects where name=current_setting('fixture.path')) then raise exception 'Revoked artwork still visible';end if;
 begin perform public.team_work_collaboration(md5('Joined')::uuid,'page',md5('page')::uuid,'library');raise exception 'Revoked project';exception when insufficient_privilege then null;end;
end;$$;
reset role;

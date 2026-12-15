-- Disposable team-release fixture only. Run inside its own rolled-back savepoint.
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
-- Simulate legacy owner/service writes, bypassing RLS to isolate trigger enforcement.
do $$
declare org uuid:=md5('org')::uuid;
begin
  begin
    insert into public.projects(organization_id,name,status) values(org,'Unauthorized','planning');
    raise exception 'Owner bypassed manager setup';
  exception when insufficient_privilege then null; end;
  perform set_config('fixture.role','service_role',true);
  begin
    insert into public.projects(organization_id,name,status) values(org,'Legacy command','active');
    raise exception 'Service bypassed manager setup';
  exception when insufficient_privilege then null; end;
  perform set_config('fixture.role','authenticated',true);
  insert into public.organizations(id,status,slug) values(md5('other-org')::uuid,'active','outside-sphere');
  insert into public.projects(organization_id,name,status) values(md5('other-org')::uuid,'Other org','planning');
  update public.projects set name=name where organization_id=org;
end; $$;
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
reset role;
insert into public.clients(id,organization_id,name) values(md5('foreign')::uuid,md5('other-org')::uuid,'Example client');
insert into public.agency_clients(id,organization_id,canonical_client_id,name)
  values(gen_random_uuid(),md5('other-org')::uuid,md5('foreign')::uuid,'Example client');
select set_config('fixture.role','anka_design_only',true),set_config('fixture.uid',md5('both')::uuid::text,true);
do $$begin
  if has_table_privilege('anka_design_only','private.sphere_client_receipts','select')
    or has_function_privilege('anka_design_only','private.sphere_onboard_client(uuid,text,uuid,jsonb)','execute')
    then raise exception 'Restricted account has raw access';end if;
end;$$;
set local role anka_design_only;
do $$
declare
  x jsonb; y jsonb; req uuid:=gen_random_uuid(); client uuid; brand uuid;
  command jsonb:='{"name":"Example client","brand_name":"First brand","domain":"https://www.Example.test/","email":"Team@example.test"}';
  project uuid; second uuid; activation uuid:=gen_random_uuid();
begin
  begin perform public.marketing_manager_projects('create_client',req,null,command);
    raise exception 'Contributor onboarded a client';exception when insufficient_privilege then null;end;
  perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
  x:=public.marketing_manager_projects();
  if x#>>'{readiness,grant}' is distinct from 'true' or x#>>'{setup,revision}' is distinct from '0'
    or x->'clients'<>'[]'::jsonb then raise exception 'Readiness or client scope %',x; end if;
  x:=public.marketing_manager_projects('save_setup',null,null,'{"revision":0,"draft":{"stage":"identity"}}');
  if x is distinct from public.marketing_manager_projects('save_setup',null,null,'{"revision":0,"draft":{"stage":"identity"}}')
    or public.marketing_manager_projects()->'setup' is distinct from x then raise exception 'Setup retry failed';end if;
  begin perform public.marketing_manager_projects('save_setup',null,null,'{"revision":0,"draft":{"stage":"wrong"}}');
    raise exception 'Stale setup accepted';exception when serialization_failure then null;end;
  x:=public.marketing_manager_projects('create_client',req,null,command);
  y:=public.marketing_manager_projects('create_client',req,null,command);
  if y->>'replayed' is distinct from 'true' or x->>'client_id' is distinct from y->>'client_id'
    or x->>'agency_id'=x->>'client_id' then raise exception 'Client receipt mismatch';end if;
  begin perform public.marketing_manager_projects('create_client',req,null,command||'{"name":"Other"}'::jsonb);
    raise exception 'Changed client retry succeeded';exception when unique_violation then null;end;
  client:=(x->>'client_id')::uuid; brand:=(x->>'brand_id')::uuid;
  y:=public.marketing_manager_projects('search_clients',null,null,'{"name":"Example","domain":"example.test","brand_name":"First","email":"team@example.test"}');
  if jsonb_array_length(y->'matches')<>1 or not (y#>'{matches,0,reasons}' @> '["name","domain","brand","email"]'::jsonb)
    or y::text like '%@%' then raise exception 'Duplicate suggestions missed or leaked data %',y; end if;
  begin perform public.marketing_manager_projects('create_client',gen_random_uuid(),null,command||'{"confirm_distinct":true}'::jsonb);
    raise exception 'Duplicate identity created';exception when unique_violation then null;end;
  begin perform public.marketing_manager_projects('create_client',gen_random_uuid(),null,'{"name":"Example","brand_name":"Different"}');
    raise exception 'Ambiguous identity created';exception when unique_violation then null;end;
  perform public.marketing_manager_projects('create_client',gen_random_uuid(),null,'{"name":"Example","brand_name":"Different","confirm_distinct":true}');
  begin perform public.marketing_manager_projects('add_brand',gen_random_uuid(),null,jsonb_build_object('client_id',md5('foreign')::uuid,'name','Not allowed'));
    raise exception 'Cross-tenant brand created';exception when insufficient_privilege then null;end;
  req:=gen_random_uuid();
  command:=jsonb_build_object('client_id',client,'name','Second brand');
  x:=public.marketing_manager_projects('add_brand',req,null,command);
  second:=(x->>'brand_id')::uuid;
  if second=brand or public.marketing_manager_projects('add_brand',req,null,command)->>'brand_id' is distinct from second::text
    or public.marketing_manager_projects('add_brand',gen_random_uuid(),null,command)->>'reused' is distinct from 'true'
    then raise exception 'Brand retry mismatch';end if;
  req:=gen_random_uuid();
  command:=jsonb_build_object('client_id',client,'brand_id',second,'type','retainer','name','Monthly service');
  x:=public.marketing_manager_projects('create',req,null,command);
  project:=(x->>'project_id')::uuid;
  perform set_config('test.created_project',project::text,true);
  if public.marketing_manager_projects('create',req,null,command)->>'project_id' is distinct from project::text
    or public.marketing_manager_projects()#>>'{projects,0,brand_id}' is distinct from second::text then raise exception 'Resume failed';end if;
  perform public.project_work_members(project,'both@example.test',array['content','marketing']);
  if public.marketing_manager_projects()#>>'{projects,0,writers}' is distinct from '1' then raise exception 'Roster count wrong'; end if;
  perform public.marketing_manager_projects('activate',activation,project);
  if public.marketing_manager_projects('activate',activation,project)->>'replayed' is distinct from 'true' then raise exception 'Activation retry failed';end if;
  x:=public.marketing_manager_projects('create',gen_random_uuid(),null,'{"name":"Internal"}');
  perform set_config('test.held_project',x->>'project_id',true);
  perform public.marketing_manager_projects('save_setup',null,null,jsonb_build_object('revision',1,
    'draft',jsonb_build_object('projectId',project,'stage','complete')));
  begin perform public.marketing_manager_projects('save_setup',null,null,
    jsonb_build_object('revision',2,'draft',jsonb_build_object('projectId',md5('Future')::uuid)));
    raise exception 'Unbound project accepted';exception when insufficient_privilege then null;end;
end;$$;
reset role;
update public.project_manager_bindings set status='revoked' where project_id=current_setting('test.created_project')::uuid;
set local role anka_design_only;
do $$begin
  if public.marketing_manager_projects()->'setup' is distinct from '{"revision":2,"draft":{}}'::jsonb then
    raise exception 'Revoked project setup was still visible';end if;
end; $$;
reset role;
select set_config('fixture.role','authenticated',true),set_config('fixture.uid',md5('mm_owner')::uuid::text,true);
do $$begin
  begin update public.projects set status='active' where id=current_setting('test.held_project')::uuid;
    raise exception 'Owner activated a project';exception when insufficient_privilege then null;end;
  perform public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',false);
  perform set_config('fixture.role','anka_design_only',true);
  perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
  begin perform public.marketing_manager_projects();raise exception 'Revoked access retained';exception when insufficient_privilege then null;end;
  begin perform public.marketing_manager_projects('activate',gen_random_uuid(),current_setting('test.held_project')::uuid);
    raise exception 'Revoked manager activated project';exception when insufficient_privilege then null;end;
end;$$;

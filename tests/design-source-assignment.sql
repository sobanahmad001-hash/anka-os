-- Scratch dependencies for the small, transactional assigned-card fixture.
alter table auth.users add email text;
alter table public.tasks add primary key(id), alter column id set default gen_random_uuid(), add user_id uuid,add created_by uuid;
create table private.project_shared_chat_messages(id uuid default gen_random_uuid(),project_id uuid,evidence jsonb,created_at timestamptz default now());
create function private.can_access_project(uuid) returns boolean language sql as $$select $1=md5('Joined')::uuid$$;
create function private.n1c_require_scope(uuid,uuid,uuid) returns text language sql as $$select 'team'::text$$;
create function private.n1c_can_assign_department(uuid,uuid,text,uuid) returns boolean language sql as $$select $4=md5('reviewer')::uuid$$;
create function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$select jsonb_build_object('title','Homepage','id',md5('page')::uuid)$$;
create function private.work_asset_card(uuid,uuid,text,uuid,boolean) returns void language sql as $$select null::void$$;
create function private.marketing_calendar_access(uuid,uuid,uuid,boolean) returns void language sql as $$select null::void$$;
create function public.marketing_activity_card_state(uuid,uuid,text,uuid) returns jsonb language sql as $$select case when $4=md5('mine')::uuid then '{}'::jsonb end$$;
insert into private.project_shared_chat_messages(project_id,evidence) values(md5('Joined')::uuid,jsonb_build_object('action','website_figma_build','page_id',md5('page')::uuid,
'build',jsonb_build_object('source','{"file_key":"Example","desktop_id":"36:822","desktop_width":1440,"mobile_id":"36:1100","mobile_width":390}'::jsonb)));
-- ASSIGNMENT CHECKS
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
do $$declare p uuid:=md5('Joined')::uuid; page uuid:=md5('page')::uuid; u uuid:=md5('designer')::uuid; state jsonb;begin
 state:=public.source_design_assignment(p,'page',page,u);
 if state->>'task' is null or state#>>'{reference,mobile_width}' is distinct from '390' then raise exception 'Missing source assignment or mobile reference';end if;
 if public.source_design_assignment(p,'page',page,u)->>'task' is distinct from state->>'task' then raise exception 'Duplicate task';end if;
 perform set_config('fixture.source_task',state->>'task',true);
 perform public.source_design_assignment(p,'guideline_logo-suite',p,u);
 perform public.source_design_assignment(p,'engagement_work_item',md5('mine')::uuid,u);
 begin perform public.source_design_assignment(p,'engagement_work_item',md5('planning')::uuid,u);raise exception 'Planning card accepted';exception when insufficient_privilege then null;end;
 begin perform public.source_design_assignment(md5('Future')::uuid,'guideline_general',md5('Future')::uuid,u);raise exception 'Wrong project';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('designer')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; t uuid:=current_setting('fixture.source_task')::uuid; s jsonb;v uuid;
d text:='https://www.figma.com/design/Example?node-id=36-822';m text:='https://www.figma.com/design/Example/Design?node-id=36%3A1100&t=t';
begin
 if not exists(select from public.my_project_design_queues()q, jsonb_array_elements(q.items)i where q.project_id=p and i->>'id'=t::text) then raise exception 'Missing from design queue';end if;
 s:=public.design_card_workspace(p,'project_task',t);
 if s#>>'{reference,desktop_width}' is distinct from '1440' then raise exception 'Missing desktop reference';end if;
 begin perform public.design_card_workspace(p,'project_task',t,'save',gen_random_uuid(),p_desktop=>d,p_mobile=>d);raise exception 'Duplicate frame';exception when invalid_parameter_value then null;end;
 begin perform public.design_card_workspace(p,'project_task',t,'save',gen_random_uuid(),p_desktop=>d,p_mobile=>replace(m,'Example','Other'));raise exception 'Mixed files';exception when invalid_parameter_value then null;end;
 insert into storage.objects values('work-card-files',concat_ws('/',p,auth.uid(),'design','project_task',t,repeat('c',64)),'{"size":"200","mimetype":"image/png"}',auth.uid()::text);
 s:=public.design_card_workspace(p,'project_task',t,'save',gen_random_uuid(),p_desktop=>d,p_mobile=>m,p_digest=>repeat('c',64),p_filename=>'homepage.png');
 v:=(s->>'saved')::uuid;
 if public.design_card_workspace(p,'project_task',t)->>'mobile' is distinct from m then raise exception 'Missing designer frame';end if;
 perform public.design_card_workspace(p,'project_task',t,'submit',gen_random_uuid(),v,p_reviewer=>md5('reviewer')::uuid);
 begin perform public.source_design_assignment(p,'page',md5('page')::uuid);raise exception 'Designer acquired project access';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
do $$declare s jsonb:=public.source_design_assignment(md5('Joined')::uuid,'page',md5('page')::uuid);begin
 if s#>>'{version,filename}' is distinct from 'homepage.png' or s#>>'{version,status}' is distinct from 'ready_for_internal_review'
 or s#>>'{version,desktop}' is distinct from 'https://www.figma.com/design/Example?node-id=36-822'
 or s#>>'{version,mobile}' is distinct from 'https://www.figma.com/design/Example/Design?node-id=36%3A1100&t=t'
 then raise exception 'Original page handoff incomplete: %',s;end if;
end;$$;
reset role;


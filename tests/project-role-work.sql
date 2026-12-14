-- Extend the existing disposable, rollback-only Design fixture.
create table private.work_content_versions(id uuid primary key,project_id uuid,document_id uuid,version integer,title text,body text,previous_id uuid,author uuid,unique(project_id,document_id,version));
create table private.work_card_primary(project_id uuid,card_kind text,card_id uuid,asset_kind text,asset_id uuid,primary key(project_id,card_kind,card_id));
create table public.project_manager_bindings(user_id uuid,status text);
create table public.engagements(id uuid,project_id uuid,organization_id uuid,name text);
create table private.marketing_activity_details(organization_id uuid,project_id uuid,engagement_id uuid,record_kind text,record_id uuid,activity_key text,channel text);
create function private.n1c_can_assign(uuid,uuid,uuid) returns boolean language sql as $$select $3=md5('reviewer')::uuid$$;
create or replace function private.n1c_require_scope(uuid,uuid,uuid) returns text language sql as $$select 'operations_admin'::text$$;
insert into public.engagements values(md5('eng')::uuid,md5('Joined')::uuid,md5('org')::uuid,'Current');
insert into auth.users(id,email) select md5(n)::uuid,n||'@example.test' from unnest(array['writer','planner','both']) n;
insert into public.organization_memberships select md5('org')::uuid,md5(n)::uuid,'team','contributor','marketing','active' from unnest(array['writer','planner','both']) n;
-- TEAM ROLE CHECKS
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
select public.project_work_members(md5('Joined')::uuid,'writer@example.test',array['content']);
select public.project_work_members(md5('Joined')::uuid,'planner@example.test',array['marketing']);
select public.project_work_members(md5('Joined')::uuid,'both@example.test',array['content','marketing']);
reset role;
select set_config('fixture.uid',md5('planner')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; req uuid:=md5('cal')::uuid; args jsonb:=jsonb_build_object('title','Reel','date','2027-01-03','channel','social','engagement',md5('eng')::uuid);
begin
 perform public.project_role_work(p,'calendar',p_request=>req,p_input=>args);
 perform public.project_role_work(p,'calendar',p_request=>req,p_input=>args);
 if jsonb_array_length(public.project_role_work(p))<>1 then raise exception 'Unexpected Marketing visibility or duplicate entry';end if;
 begin perform public.project_role_work(p,'save','project_task',req,gen_random_uuid(),null,'{"copy":"wrong","needs_design":false}');raise exception 'Marketing wrote content';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('writer')::uuid::text,true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; r uuid:=md5('brief1')::uuid;args jsonb:='{"copy":"Homepage text","needs_design":true,"instructions":"Use both frames","keywords":"security","seo_title":"Home"}';
begin
 perform public.project_role_work(p,'submit','page',s,r,null,args);
 perform public.project_role_work(p,'submit','page',s,r,null,args);
 if public.project_role_work(p,'read','page',s)->>'copy' is distinct from 'Homepage text' then raise exception 'Copy did not reopen';end if;
 begin perform public.project_role_work(p,'submit','page',s,gen_random_uuid(),null,args);raise exception 'Stale save';exception when serialization_failure then null;end;
 begin perform public.project_role_work(p,'review','page',s,p_previous=>r);raise exception 'Writer approved';exception when insufficient_privilege then null;end;
 begin perform public.project_role_work(md5('Future')::uuid);raise exception 'Other project exposed';exception when insufficient_privilege then null;end;
 begin perform public.project_role_work(p,'calendar',p_request=>gen_random_uuid());raise exception 'Writer created calendar entry';exception when insufficient_privilege then null;end;
 perform public.project_role_work(p,'submit','project_task',md5('cal')::uuid,md5('copy2')::uuid,null,'{"copy":"Post this","needs_design":false}');
end;$$;
reset role;
select set_config('fixture.uid',md5('designer')::uuid::text,true);
set local role anka_design_only;
do $$begin
 if public.project_role_work(md5('Joined')::uuid,'design_briefs')#>>'{0,detail,instructions}' is distinct from 'Use both frames' then raise exception 'Design brief missing';end if;
 begin perform public.project_role_work(md5('Joined')::uuid);raise exception 'Designer got writing queue';exception when insufficient_privilege then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('both')::uuid::text,true);
set local role anka_design_only;
do $$begin
 if (select lanes from public.my_project_work_roles()) is distinct from array['content','marketing'] then raise exception 'Combined grants missing';end if;
 if public.project_role_work(md5('Joined')::uuid,'read','project_task',md5('cal')::uuid)->>'copy' is distinct from 'Post this' then raise exception 'Combined roles cannot reopen';end if;
end;$$;
reset role;
select set_config('fixture.uid',md5('reviewer')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
do $$begin
 if public.project_role_work(md5('Joined')::uuid,'review','project_task',md5('cal')::uuid,p_previous=>md5('copy2')::uuid)->>'approved' is distinct from md5('copy2')::uuid::text then raise exception 'Manager review failed';end if;
 perform public.project_work_members(md5('Joined')::uuid,'writer@example.test',array[]::text[]);
end;$$;
reset role;
select set_config('fixture.uid',md5('writer')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$begin
 if exists(select from public.my_project_work_roles()) then raise exception 'Removed grant persisted';end if;
end;$$;
reset role;

-- Disposable team-release fixtures only. Existing Joined page has submitted copy v1.
-- CHECKS
delete from private.design_assignment_sources where source_kind='page';
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$
declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; writer uuid:=md5('both')::uuid; mgr uuid:=md5('mm_manager')::uuid;
 designer uuid:=md5('designer')::uuid; task uuid; d uuid;
 q jsonb; note uuid; ver uuid:=md5('brief1')::uuid; prior uuid; v2 uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
begin
 perform set_config('request.path','/rpc/sphere_private_draft',true); perform public.hybrid_oauth_api_guard();
 perform set_config('request.path','/rpc/sphere_handoffs',true); perform public.hybrid_oauth_api_guard();
 begin perform 1 from private.sphere_drafts;raise exception 'private table exposed';exception when insufficient_privilege then null;end;
 perform public.set_team_work_plan(p,'page',s,writer,current_date,'normal',0);
 perform public.project_role_work(p,'changes_copy','page',s,req,ver,'{"reason":"Revise"}');
 perform public.project_role_work(p,'changes_copy','page',s,req,ver,'{"reason":"Revise"}');
 perform set_config('fixture.uid',writer::text,true);
 q:=public.sphere_handoffs();
 if (select count(*) from jsonb_array_elements(q) r where r->>'source'=s::text)<>1 then raise exception 'Handoff missing or duplicated: %',q;end if;
 select (r->>'id')::uuid into note from jsonb_array_elements(q) r where r->>'source'=s::text;
 perform public.sphere_handoffs('read',note);
 if not exists(select from jsonb_array_elements(public.sphere_handoffs()) r where r->>'id'=note::text and r->>'read' is not null)
 then raise exception 'Read receipt missing';end if;
 perform set_config('fixture.uid',mgr::text,true);
 begin perform public.sphere_handoffs('resolve',note);raise exception 'Resolved other recipient';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',writer::text,true);
 perform public.sphere_handoffs('resolve',note);
 if exists(select from jsonb_array_elements(public.sphere_handoffs()) r where r->>'id'=note::text) then raise exception 'Resolved notice returned';end if;
 q:=public.sphere_private_draft(writer,p,'page',s,'form','save',null,ver::text,'{"copy":"My draft","needs_design":true}');
 prior:=(q->>'token')::uuid;
 if public.sphere_private_draft(writer,p,'page',s,'form')#>>'{body,copy}' is distinct from 'My draft' then raise exception 'Missing private draft';end if;
 if public.project_role_work(p,'read','page',s)->>'version' is distinct from ver::text then raise exception 'Private write changed formal version';end if;
 if public.sphere_private_draft(writer,p,'page',s,'form','save',null,ver::text,'{"copy":"Stale"}')->>'conflict' is distinct from 'true'
 then raise exception 'Concurrent draft silently overwritten';end if;
 perform set_config('fixture.uid',mgr::text,true);
 if public.sphere_private_draft(mgr,p,'page',s,'form')->>'body' is not null then raise exception 'Private draft visible to manager';end if;
 begin perform public.sphere_private_draft(writer,p,'page',s,'form');raise exception 'Manager spoofed another actor';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',writer::text,true);
 perform public.project_role_work(p,'submit','page',s,v2,ver,'{"copy":"Revised headline","needs_design":true,"instructions":"New image"}');
 if public.sphere_private_draft(writer,p,'page',s,'form')->>'stamp' is distinct from ver::text then raise exception 'Missing stale base';end if;
 q:=public.sphere_private_draft(writer,p,'page',s,'form','clear',prior);
 if q->>'body' is not null or q->>'token'=prior::text then raise exception 'Clear failed';end if;
 if public.sphere_private_draft(writer,p,'page',s,'form','save',prior,ver::text,'{"copy":"Old"}')->>'conflict' is distinct from 'true'
 then raise exception 'Cleared draft resurrected';end if;
 perform public.sphere_private_draft(writer,p,'page',s,'form','save',(q->>'token')::uuid,v2::text,'{"copy":"Another draft"}');
 perform set_config('fixture.uid',mgr::text,true);
 if (select count(*) from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text)<>1 then raise exception 'Missing manager review notice';end if;
 perform public.set_team_work_plan(p,'page',s,null,current_date,'normal',1);
 perform set_config('fixture.uid',writer::text,true);
 begin perform public.sphere_private_draft(writer,p,'page',s,'form');raise exception 'Removed writer restored private draft';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',mgr::text,true);
 perform public.project_role_work(p,'approve_copy','page',s,gen_random_uuid(),v2);
 perform public.project_role_work(p,'assign','page',s,gen_random_uuid(),v2,jsonb_build_object('designer',designer));
 task:=(public.project_role_work(p,'read','page',s)->>'task')::uuid;
 perform set_config('fixture.uid',designer::text,true);
 if (select count(*) from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text)<>1 then raise exception 'Missing linked design notice';end if;
 perform public.sphere_private_draft(designer,p,'project_task',task,'design','save',null,v2::text,'{"note":"Frame concept"}');
 if public.sphere_private_draft(designer,p,'project_task',task,'design')#>>'{body,note}' is distinct from 'Frame concept' then raise exception 'Designer note lost';end if;
 begin perform public.sphere_private_draft(designer,p,'page',s,'form');raise exception 'Designer restored copy draft';exception when insufficient_privilege then null;end;
 d:=(public.design_card_workspace(p,'project_task',task,'save',gen_random_uuid(),p_copy=>v2,
  p_desktop=>'https://www.figma.com/design/Example?node-id=36-822',
  p_mobile=>'https://www.figma.com/design/Example?node-id=36-1100')->>'saved')::uuid;
 perform public.design_card_workspace(p,'project_task',task,'submit',gen_random_uuid(),d,p_reviewer=>mgr,p_copy=>v2);
 if exists(select from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text) then raise exception 'Handoff survived designer submission';end if;
 perform set_config('fixture.uid',mgr::text,true);
 if (select count(*) from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text)<>1 then raise exception 'Missing design review';end if;
 perform public.project_role_work(p,'changes_design','page',s,gen_random_uuid(),v2,jsonb_build_object('design_version',d,'reason','Revise frame'));
 perform set_config('fixture.uid',designer::text,true);
 if (select count(*) from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text)<>1 then raise exception 'Missing revision notice';end if;
 perform public.sphere_private_draft(designer,p,'page',s,'shared','save',null,d::text,'"Draft team message"');
 if public.sphere_private_draft(designer,p,'page',s,'shared')->>'body' is distinct from 'Draft team message' then raise exception 'Message lost';end if;
 begin perform public.sphere_private_draft(designer,p,'page',s,'reason');raise exception 'Designer got manager draft access';exception when insufficient_privilege then null;end;
end;$$;
reset role;
delete from private.project_design_queue_members where project_id=md5('Joined')::uuid and user_id=md5('designer')::uuid;
set local role anka_design_only;
do $$ declare p uuid:=md5('Joined')::uuid; s uuid:=md5('page')::uuid; designer uuid:=md5('designer')::uuid;
begin
 begin perform public.sphere_private_draft(designer,p,'page',s,'shared');raise exception 'Revoked role restored message';exception when insufficient_privilege then null;end;
 if exists(select from jsonb_array_elements(public.sphere_handoffs()) r where r->>'source'=s::text) then raise exception 'Revoked role received notice';end if;
end;$$;
reset role;

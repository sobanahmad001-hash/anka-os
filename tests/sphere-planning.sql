-- Run inside a rollback-only synthetic team-release fixture with N1 assignment checks.
insert into public.departments(organization_id,id) values(md5('org')::uuid,'content') on conflict do nothing;
insert into public.agency_clients(id,organization_id,name,canonical_client_id) values(md5('agency')::uuid,md5('org')::uuid,'Client',md5('client')::uuid);
insert into public.brands(id,organization_id,client_id,name,status) values(md5('brand')::uuid,md5('org')::uuid,md5('agency')::uuid,'Brand','active');
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
set local role authenticated;
select public.marketing_manager_access(md5('org')::uuid,'mm_manager@example.test',true);
reset role;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $tests$
declare
 p uuid; rp uuid; req uuid:=gen_random_uuid(); writer uuid:=md5('both')::uuid;
 payload jsonb; result jsonb; duplicate jsonb; plan jsonb; id uuid; page uuid;
begin
 perform set_config('request.path','/rpc/sphere_plan',true);
 perform public.hybrid_oauth_api_guard();
 p:=(public.marketing_manager_projects('create',gen_random_uuid(),null,'{"name":"Internal calendar"}')->>'project_id')::uuid;
 perform set_config('fixture.test_project',p::text,true);
 perform public.project_work_members(p,'both@example.test',array['content','marketing']);
 plan:=public.sphere_plan(p,'list');
 if plan->'pages'<>'[]'::jsonb or jsonb_array_length(plan->'reviewers')<>1 or jsonb_array_length(plan->'services')<>4
    then raise exception 'Not a clean planning fixture: %',plan; end if;
 payload:=jsonb_build_object('activate',true,'timezone','UTC','objectives','Review handoff','services','["website","organic","custom"]'::jsonb,
 'items',jsonb_build_array(
   jsonb_build_object('type','page','service','website','title','First page','slug','/services/','due','2027-01-02','assignee',writer),
   jsonb_build_object('type','activity','service','organic','title','Campaign','due','2027-01-03','event_date','2027-01-04','depends_on',0),
   jsonb_build_object('type','task','service','custom','title','Check text','due','2027-01-05','depends_on',1)
 ));
 begin perform public.sphere_plan(p,'apply',jsonb_set(payload,'{items,2,depends_on}','2'),req);
   raise exception 'Forward dependency accepted'; exception when invalid_parameter_value then null;end;
 if public.sphere_plan(p,'list')->>'status'<>'planning' then raise exception 'Partial activation';end if;
 result:=public.sphere_plan(p,'apply',payload,req);
 if public.sphere_plan(p,'apply',payload,req) is distinct from result then raise exception 'Unexpected replay';end if;
 begin perform public.sphere_plan(p,'apply',payload||'{"objectives":"Changed"}',req); raise exception 'Changed retry accepted';
   exception when unique_violation then null;end;
 plan:=public.sphere_plan(p,'list');
 if jsonb_array_length(plan->'plans')<>1 or jsonb_array_length(plan->'pages')<>1 or plan#>>'{pages,0,slug}'<>'/services'
   or plan->>'status'<>'active' then raise exception 'Missing canonical page, activation or receipt: %',plan;end if;
 begin perform public.sphere_plan(p,'apply',payload,gen_random_uuid());raise exception 'Duplicate page path accepted';
   exception when unique_violation then null;end;
 id:=(result#>>'{items,1,id}')::uuid;
 page:=(result#>>'{items,0,id}')::uuid;
 perform public.set_team_work_plan(p,'project_task',id,writer,'2027-01-03','high',1);
 perform set_config('fixture.uid',writer::text,true);
 begin perform public.sphere_plan(p,'apply',payload,req);raise exception 'Contributor applied plan'; exception when insufficient_privilege then null;end;
 if public.project_role_work(p,'read','page',page)->>'title'<>'First page' then raise exception 'Cannot open first page';end if;
 perform set_config('fixture.uid',md5('mm_manager')::uuid::text,true);
 rp:=(public.marketing_manager_projects('create',gen_random_uuid(),null,jsonb_build_object('name','Client retainer','type','retainer',
   'client_id',md5('client')::uuid,'brand_id',md5('brand')::uuid))->>'project_id')::uuid;
 payload:='{"services":["organic"],"activate":true,"objectives":"Calendar","timezone":"America/New_York","period_start":"2027-01-01","period_end":"2027-01-31","renewal":"manual","items":[{"type":"activity","service":"organic","title":"Client campaign","due":"2027-01-08"}]}';
 result:=public.sphere_plan(rp,'apply',payload,gen_random_uuid());
 duplicate:=public.sphere_plan(rp,'apply',payload-'activate',gen_random_uuid());
 if duplicate is distinct from result then raise exception 'Duplicated retainer activity';end if;
 begin perform public.sphere_plan(rp,'apply',payload||'{"period_start":"2027-01-02"}',gen_random_uuid());raise exception 'Overlap accepted';
   exception when unique_violation then null;end;
end;$tests$;
reset role;
do $tests$
declare p uuid:=current_setting('fixture.test_project')::uuid;
begin
 if exists(select from public.engagements e where e.project_id=p) or exists(select from private.marketing_activity_details d where d.project_id=p)
   then raise exception 'Internal client binding or channel mapping'; end if;
 if (select count(*) from private.team_work_plan where project_id=p)<>3 or (select count(*) from public.tasks where project_id=p)<>2
    or (select count(*) from public.task_dependencies where project_id=p)<>1 then raise exception 'Wrong source count';end if;
 if not exists(select from public.tasks where project_id=p and title='Campaign' and assigned_to=md5('both')::uuid and due_date='2027-01-04')
    then raise exception 'Reassignment or activity date lost';end if;
 if not exists(select from private.marketing_activity_details d cross join lateral
    private.marketing_delivery_slot(d.organization_id,d.project_id,d.record_kind,d.record_id) s
    where d.draft_deadline='2027-01-08' and s.zone='America/New_York') then raise exception 'Plan timezone lost';end if;
 if (select count(*) from private.sphere_plan_receipts where period_start is not null)<>1
    or not exists(select from private.marketing_activity_details where draft_deadline='2027-01-08' and engagement_id is not null)
   then raise exception 'Retainer period mapping lost'; end if;
end;$tests$;

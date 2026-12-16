insert into public.tasks(id,project_id,organization_id,department_id,status,title,assigned_to,due_date)
 select md5(n)::uuid,md5('Joined')::uuid,md5('org')::uuid,lane,'ready',n,md5(person)::uuid,current_date
 from (values ('direct','content','both'),('other','content','designer'),('wrong lane','development','both'),('old','marketing','both')) v(n,lane,person);
update public.tasks set archived_at=now() where id=md5('old')::uuid;
insert into public.work_items(id,project_id,organization_id,department_id,status,title,assignee_id,description)
 values(md5('direct item')::uuid,md5('Joined')::uuid,md5('org')::uuid,'marketing','not_started','direct item',md5('both')::uuid,'private notes');
select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare q jsonb:=public.my_team_queue()#>'{0,direct}';begin
 if q is null or jsonb_array_length(q)<>2 or not (q @> '[{"title":"direct"},{"title":"direct item"}]')
   or q::text like '%private notes%' then raise exception 'Invalid direct assignment visibility %',q;end if;
 begin perform private.sphere_production_queue();raise exception 'private access';exception when insufficient_privilege then null;end;
end;$$;
reset role;
update public.tasks set assigned_to=null where id=md5('direct')::uuid;
update public.work_items set deleted_at=now() where id=md5('direct item')::uuid;
set local role anka_design_only;
do $$begin if public.my_team_queue()#>'{0,direct}' is distinct from '[]'::jsonb then raise exception 'Stale work';end if;end;$$;
reset role;

-- Run under an authorized Sphere manager fixture in a rollback-only session.
begin;
do $new$
declare p uuid; s jsonb; r jsonb; q jsonb; v jsonb; c uuid;
begin
 p:=(public.marketing_manager_projects('create',gen_random_uuid(),null,jsonb_build_object('name','Discovery rehearsal '||left(gen_random_uuid()::text,8)))->>'project_id')::uuid;
 s:=public.sphere_production(p);
 perform public.team_work_collaboration(p,'guideline_general',p,'read');
 if s->>'revision' is distinct from '0' or public.sphere_plan(p,'list')->>'intake' is distinct from 'discovery' then raise exception 'new project bypass';end if;
 v:='{"answers":{"name":"Example"},"status":{"name":"Observed"},"tracks":[],"models":[],"summary":"","approver":"","notes":"","foundation":{},"sources":{}}'::jsonb;
 perform public.sphere_production(p,'draft',jsonb_build_object('request',gen_random_uuid(),'revision',0,'draft',v));
 if public.sphere_plan(p,'list')->>'intake' is distinct from 'discovery' then raise exception 'partial passed';end if;
 q:=jsonb_build_object('activate',true,'timezone','UTC','objectives','Check discovery','services','["website"]'::jsonb,
 'items',jsonb_build_array(jsonb_build_object('type','page','service','website','title','Discovery test','slug','/discovery/','due',current_date+15)));
 begin perform public.sphere_plan(p,'apply',q,gen_random_uuid());raise exception 'bypass';exception when check_violation then null;end;
 v:=v||'{"answers":{"name":"Example","offers":"Testing","audience":"Testers","goal":"Release","limits":"Test only"},"status":{"name":"Observed","offers":"Confirmed","audience":"Confirmed","goal":"Confirmed","limits":"Confirmed"},"summary":"Testing the manager discovery process","approver":"Manager"}'::jsonb;
 perform public.sphere_production(p,'draft',jsonb_build_object('request',gen_random_uuid(),'revision',1,'draft',v));
 if public.sphere_plan(p,'list')->>'intake' is distinct from 'plan' then raise exception 'complete document did not unlock setup';end if;
 r:=public.sphere_plan(p,'apply',q,gen_random_uuid());
 s:=public.sphere_production(p);
 c:=(r#>>'{items,0,id}')::uuid;
 if not exists(select from jsonb_array_elements(s->'cards') x where x->>'id'=c::text and x->>'dependency' like 'M1%') then raise exception 'M1 missing';end if;
 v:=v||jsonb_build_object('models',jsonb_build_array(c),'tracks','["website"]'::jsonb);
 perform public.sphere_production(p,'activate',jsonb_build_object('request',gen_random_uuid(),'revision',2,'stamp',s->'stamp','draft',v,'items','[]'::jsonb));
 if public.sphere_plan(p,'list')->>'intake' is distinct from 'active' then raise exception 'M1 failed';end if;
 perform public.sphere_production(p,'draft',jsonb_build_object('request',gen_random_uuid(),'revision',3,'draft',v||'{"summary":""}'));
 if public.sphere_plan(p,'list')->>'intake' is distinct from 'active' then raise exception 'partial edit stopped active plan';end if;
end;$new$;
rollback;

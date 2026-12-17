-- Keep manager proposals and decisions in the existing project revision log.
-- No new task store. A failed M1 rolls back the scopes and assignments together.
set local lock_timeout='5s';

create or replace function public.sphere_manager_flow(p_project uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $flow$
declare
 a uuid:=auth.uid(); o uuid; req uuid; fp text; st jsonb; plan jsonb; draft jsonb;
 result jsonb; catalog jsonb; choices jsonb; refs jsonb; tracks jsonb; payload jsonb;
 r private.sphere_production_log; prev private.sphere_production_log;
 cfg jsonb; reason text; target uuid; mode text; found_item boolean; personal jsonb;
begin
 if auth.role() is distinct from 'anka_design_only' or a is null or auth.jwt()->>'client_id' is not null
 then raise insufficient_privilege;end if;
 select organization_id into o from public.projects where id=p_project and archived_at is null;
 if o is null or not private.bound_marketing_manager(o,p_project,a) then raise insufficient_privilege;end if;
 if p_action is null or p_action not in ('read','share','start','policy','add') or jsonb_typeof(p_input) is distinct from 'object'
    or octet_length(p_input::text)>73000 then raise invalid_parameter_value;end if;
 if p_action<>'read' then
   perform pg_advisory_xact_lock(hashtextextended('production/'||p_project::text,18));
   perform 1 from public.projects where id=p_project and archived_at is null for update;
   perform 1 from public.project_manager_bindings b join private.active_team_managers m using(organization_id,user_id)
    where b.project_id=p_project and b.organization_id=o and b.user_id=a and b.status='active' for share of b;
   if not found then raise insufficient_privilege;end if;
   req:=(p_input->>'request')::uuid;
   if req is null then raise invalid_parameter_value;end if;
   fp:=encode(sha256(convert_to('manager/'||p_action||p_input::text,'UTF8')),'hex');
   select * into prev from private.sphere_production_log where request_id=req;
   if found then
     if (prev.actor,prev.project_id,prev.fingerprint) is distinct from (a,p_project,fp) then raise invalid_parameter_value;end if;
     return jsonb_build_object('revision',prev.revision,'replay',true,'request',req);
   end if;
 end if;
 st:=public.sphere_production(p_project);
 if p_action='read' then
   catalog:=public.sphere_plan(p_project,'list');
   select s.draft->'plan' into personal from private.sphere_setup_progress s
     where s.actor_id=a and s.organization_id=o and s.draft->>'projectId'=p_project::text
     and s.draft->>'stage' in ('scope','review') and not s.draft?'attempt'
     and jsonb_array_length(s.draft#>'{plan,items}')>0;
   return st||jsonb_build_object('catalog',catalog,'personal',personal,
     'earlyOptions',coalesce((select jsonb_agg(i.source_id) from private.sphere_plan_items i
      join private.sphere_plan_receipts t using(project_id,request_id)
      where i.project_id=p_project and i.item_type='task' and not i.needs_design
       and t.input->'items'->i.position->>'gate'='research'),'[]'),
     'events',coalesce((select jsonb_agg(e order by e.revision desc) from
       (select revision,actor,created_at,operation,decisions->'workflow' as policy
        from private.sphere_production_log where project_id=p_project and operation in ('policy','start','share','add')
        order by revision desc limit 15)e),'[]'));
 end if;
 if st->>'revision' is distinct from p_input->>'revision' or st->>'stamp' is distinct from p_input->>'stamp'
   then raise exception 'Project changed. Refresh and review the latest plan.' using errcode='40001';end if;
 select * into r from private.sphere_production_log where project_id=p_project order by revision desc limit 1;
 if not found or not private.sphere_intake_ready(r.draft) then raise exception 'Complete and save Discovery first.';end if;
 draft:=r.draft;
 if p_action='share' then
   if r.decisions?'1' then raise exception 'The plan is already active. Add work using the active plan.';end if;
   plan:=p_input->'plan';
   if jsonb_typeof(plan->'items') is distinct from 'array' or jsonb_array_length(plan->'items') not between 1 and 50
    or jsonb_typeof(plan->'services') is distinct from 'array' or length(trim(coalesce(plan->>'objectives',''))) not between 1 and 4000
    or octet_length(plan::text)>55000 or plan?'activate'
    or jsonb_typeof(p_input->'references') is distinct from 'array'
    or jsonb_typeof(plan->'objectives') is distinct from 'string'
    or exists(select from jsonb_array_elements(plan->'items') i where jsonb_typeof(i) is distinct from 'object'
      or coalesce(i->>'service','') not in ('creative','custom','website','organic')
      or jsonb_typeof(i->'title') is distinct from 'string' or (i?'brief' and jsonb_typeof(i->'brief') is distinct from 'string')
      or coalesce(i->>'gate','') not in ('','identity','research') or (i?'gate' and i->>'type' is distinct from 'task'))
    then raise exception 'Review the objective and 1 to 50 assignments. Keep shared briefs under 55 KB.';end if;
   draft:=draft||jsonb_build_object('execution',jsonb_build_object('plan',plan,'references',p_input->'references',
    'goal',draft#>'{answers,goal}','actor',a,'at',now(),'version',r.revision+1));
   if octet_length(draft::text)>75000 then raise exception 'Shorten the Discovery notes or plan briefs.';end if;
 elsif p_action='start' then
   if r.decisions?'1' then raise exception 'Already active. Use the current project plan.';end if;
   plan:=draft#>'{execution,plan}';
   choices:=draft#>'{execution,references}';
   if r.operation<>'share' or plan is null or jsonb_typeof(choices) is distinct from 'array'
     or draft#>'{execution,goal}' is distinct from draft#>'{answers,goal}'
     or draft#>>'{execution,version}' is distinct from r.revision::text
    then raise exception 'Review and save the current proposal before activation.';end if;
   if exists(select from private.sphere_plan_receipts where project_id=p_project)
    then raise exception 'Assignments already exist. Review the existing services and approve M1 without recreating work.';end if;
   result:=public.sphere_plan(p_project,'apply',plan||jsonb_build_object('activate',true),req);
   select coalesce(jsonb_agg(i->'id' order by n),'[]') into refs from jsonb_array_elements(result->'items') with ordinality e(i,n)
      where i->>'kind'='page' and choices @> jsonb_build_array(n-1);
   if jsonb_array_length(refs)<>jsonb_array_length(choices) then raise exception 'Choose only reference pages from the reviewed proposal.';end if;
   st:=public.sphere_production(p_project);
   tracks:=plan->'services';
   draft:=draft||jsonb_build_object('tracks',tracks,'models',refs);
   payload:=jsonb_build_object('request',gen_random_uuid(),'revision',r.revision,'stamp',st->'stamp','items','[]'::jsonb,'draft',draft);
   perform public.sphere_production(p_project,'activate',payload);
   select * into strict r from private.sphere_production_log where project_id=p_project order by revision desc limit 1;
   draft:=draft-'execution'; r.active:=r.active-'execution';
   r.decisions:=r.decisions||jsonb_build_object('workflow',jsonb_build_object('mode','enforced','actor',a,'at',now()));
 elsif p_action='add' then
   plan:=p_input->'plan';
   if not r.decisions?'1' or jsonb_typeof(plan->'services') is distinct from 'array'
     or (r.active->'tracks' @> (plan->'services')) is not true or plan?'activate'
     then raise exception 'Add work only within the approved services. Review scope changes separately.';end if;
   result:=public.sphere_plan(p_project,'apply',plan,req);
   if result->>'request_id' is distinct from req::text then raise exception 'This period was already planned.';end if;
 elsif p_action='policy' then
   mode:=p_input->>'mode';reason:=btrim(p_input->>'reason');
   if not r.decisions?'1' or mode is null or mode not in ('guided','enforced','override')
    or coalesce(length(reason),0) not between 10 and 600 then raise exception 'Select a mode and record a reason of 10 to 600 characters.';end if;
   cfg:=jsonb_build_object('mode',mode,'reason',reason,'actor',a,'at',now());
   if mode='override' then
     target:=(p_input->>'target')::uuid;
     select exists(select from private.sphere_plan_items i join private.sphere_plan_receipts t using(project_id,request_id)
       where i.project_id=p_project and i.source_kind='project_task' and i.source_id=target and i.item_type='task'
         and not i.needs_design and t.input->'items'->i.position->>'gate'='research') into found_item;
     if not found_item then raise exception 'Only preparatory research can start early.';end if;
     cfg:=cfg||jsonb_build_object('target',target);
   end if;
   r.decisions:=r.decisions||jsonb_build_object('workflow',cfg);
 end if;
 insert into private.sphere_production_log(project_id,revision,actor,request_id,operation,fingerprint,draft,active,decisions,created_at)
   values(p_project,r.revision+1,a,req,p_action,fp,draft,r.active,r.decisions,clock_timestamp());
 return jsonb_build_object('revision',r.revision+1,'request',req,'items',result->'items');
end;$flow$;
revoke all on function public.sphere_manager_flow(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sphere_manager_flow(uuid,text,jsonb) to anka_design_only;

-- Apply extra sequencing only to tasks explicitly tagged in reviewed plans.
-- A head start never lifts explicit task dependencies, design checks or release gates.
do $migration$
declare src text:=pg_get_functiondef('private.production_wait(uuid,text,uuid,boolean)'::regprocedure);
 anchor text:='if k=''guideline_general'' then return null;end if;';
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected production gate definition';end if;
 execute replace(src,anchor,anchor||$gates$
 if k='project_task' then
   declare gate text; early boolean;
   begin
    select t.input->'items'->i.position->>'gate',
      not i.needs_design and not design and coalesce(
        r.decisions#>>'{workflow,mode}'='guided' or
        (r.decisions#>>'{workflow,mode}'='override' and r.decisions#>>'{workflow,target}'=c::text),false)
    into gate,early from private.sphere_plan_items i join private.sphere_plan_receipts t using(project_id,request_id)
     where i.project_id=p and i.source_kind=k and i.source_id=c and i.item_type='task';
    if gate='identity' and not r.decisions?'2' then return 'M2 · Choose the brand direction';end if;
    if gate='research' and not early and
      (not r.decisions?'2' or not r.decisions?'3' or private.production_brand(p)='changed' or
       r.decisions#>>'{3,brand}' is distinct from private.production_brand(p))
     then return 'M3 · Review current visual identity';end if;
   end;
 end if;
$gates$);
end;$migration$;
notify pgrst,'reload schema';

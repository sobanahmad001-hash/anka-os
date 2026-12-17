-- One discovery document per Sphere project, using the existing revision log.
-- A missing row is an empty questionnaire, including for future projects.
-- No backfill, synthetic approvals, or changes to existing team records.
set local lock_timeout='5s';

create function private.sphere_intake_ready(v jsonb) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(v->'summary')='string' and length(btrim(v->>'summary', E' \t\n\r'))>=20
   and jsonb_typeof(v->'approver')='string' and (v->>'approver') ~ '[^[:space:]]'
   and not exists(select from unnest(array['name','offers','audience','goal','limits']) k
     where jsonb_typeof(v#>array['answers',k]) is distinct from 'string'
        or not (v#>>array['answers',k] ~ '[^[:space:]]')
        or coalesce(v#>>array['status',k],'') not in ('Confirmed','Observed','Proposed')),false)
$$;
create function private.sphere_intake_stage(p uuid) returns text
language sql stable set search_path='' as $$
 select case when l.decisions ? '1' and l.active<>'{}' then 'active'
             when private.sphere_intake_ready(l.draft) then 'plan' else 'discovery' end
 from public.projects j join public.organizations o on o.id=j.organization_id and o.slug='anka-sphere'
 left join lateral (select active,decisions,draft from private.sphere_production_log
                    where project_id=p order by revision desc limit 1) l on true
 where j.id=p and j.archived_at is null
$$;
revoke all on function private.sphere_intake_ready(jsonb),private.sphere_intake_stage(uuid)
 from public,anon,authenticated,anka_design_only,service_role;

-- Keep authorization, idempotent replays and the existing milestone logic intact.
-- Fail the entire migration on an unexpected definition.
do $patch$
declare op record; src text;
begin
 for op in select * from (values
 ('private.production_wait(uuid,text,uuid,boolean)',
  $a$if not found or r.active='{}' or k='guideline_general' then return null;end if;$a$,
  $b$if not found or r.active='{}' or not r.decisions?'1' then
    case private.sphere_intake_stage(p)
      when 'discovery' then return 'M0 · Complete and save project discovery';
      when 'plan' then return 'M1 · Approve the execution plan';
      else return null;
    end case;
  end if;
  if k='guideline_general' then return null;end if;$b$),
 ('private.production_release(uuid,uuid)',
  $a$if not found or not coalesce(r.active->'tracks' ? 'website',false) then return true;end if;$a$,
  $b$if private.sphere_intake_stage(p) is not null and
     (r.decisions?'1' and r.active->'tracks'?'website') is not true then return false;end if;
  if not coalesce(r.active->'tracks' ? 'website',false) then return true;end if;$b$),
 ('public.sphere_production(uuid,text,jsonb)',
  $a$if p_action='activate' then$a$,
  $b$if p_action='activate' then
   if private.sphere_intake_stage(p_project) is not null and
     (not private.sphere_intake_ready(v) or
      (v - array['tracks','models','start']) is distinct from (r.draft - array['tracks','models','start'])) then
      raise exception 'Save the completed discovery document before approving M1.' using errcode='23514';
   end if;$b$),
 ('public.sphere_production(uuid,text,jsonb)',
  $a$or entry->>'dependency' is not null or deadline is null$a$,
  $b$or (entry->>'dependency' is not null and not
        (p_action='activate' and entry->>'dependency'='M1 · Approve the execution plan')) or deadline is null$b$),
 ('public.sphere_plan(uuid,text,jsonb,uuid)',
  $a$return jsonb_build_object('type',project.engagement_type,$a$,
  $b$return jsonb_build_object('intake',private.sphere_intake_stage(p_project),'type',project.engagement_type,$b$),
 ('public.sphere_plan(uuid,text,jsonb,uuid)',
  $a$if jsonb_typeof(p_input->'items') is distinct from 'array'$a$,
  $b$if private.sphere_intake_stage(p_project)='discovery' then
    raise exception 'Save project discovery before setting up services and assignments.' using errcode='23514';
  end if;
  if jsonb_typeof(p_input->'items') is distinct from 'array'$b$),
 ('public.set_team_work_plan(uuid,text,uuid,uuid,date,text,integer)',
  $a$if p_revision=0 then$a$,
  $b$if p_assignee is not null and private.sphere_intake_stage(p_project)='discovery' then
    raise exception 'Save project discovery before assigning work.' using errcode='23514';
  end if;
  if p_revision=0 then$b$),
 ('private.sphere_production_queue()',
  $a$result:=result||jsonb_build_array(project||jsonb_build_object('cards',cards,'designs',designs));$a$,
  $b$result:=result||jsonb_build_array(project||jsonb_build_object('cards',cards,'designs',designs,
    'intake',private.sphere_intake_stage(p)));$b$),
 ('public.project_role_work(uuid,text,text,uuid,uuid,uuid,jsonb)',
  $a$if (guard->>'manager')::boolean is not true then raise insufficient_privilege; end if;$a$,
  $b$if (guard->>'manager')::boolean is not true then raise insufficient_privilege; end if;
   if p_action='assign' and private.sphere_intake_stage(p_project) in ('discovery','plan') then
    raise exception 'Approve discovery and the execution plan before design handoff.' using errcode='23514';
   end if;$b$),
 ('public.source_design_assignment(uuid,text,uuid,uuid)',
  $a$if p_designer is not null and task is null then$a$,
  $b$if p_designer is not null and private.sphere_intake_stage(p_project) in ('discovery','plan') then
   raise exception 'Approve discovery and the execution plan before design handoff.' using errcode='23514';
 end if;
 if p_designer is not null and task is null then$b$),
 ('public.record_page_figma_design(uuid,uuid,uuid,boolean)',
  $a$if r.checked_at<now()-interval '15 minutes'$a$,
  $b$if private.sphere_intake_stage(p_project) in ('discovery','plan') then
   raise exception 'Approve discovery and the execution plan before design submission.' using errcode='23514';
 end if;
 if r.checked_at<now()-interval '15 minutes'$b$),
 ('private.sphere_repeat_generate(private.sphere_repeats)',
  $a$if found then return existing;end if;$a$,
  $b$if found then return existing;end if;
 if private.sphere_intake_stage(s.project_id) in ('discovery','plan') then
   raise exception 'Approve discovery and the execution plan before generating recurring work.' using errcode='23514';
 end if;$b$)
 ) x(signature,anchor,replacement)
 loop
  src:=pg_get_functiondef(op.signature::regprocedure);
  if cardinality(string_to_array(src,op.anchor))<>2 then raise exception 'Review % before migrating',op.signature;end if;
  execute replace(src,op.anchor,op.replacement);
 end loop;
end;$patch$;

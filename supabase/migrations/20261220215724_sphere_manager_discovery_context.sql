-- Bind private manager requests to the saved Discovery revision. Keep drafts out
-- of team prompts, research, shared messages and other projects.
set local lock_timeout='5s';
create function private.sphere_manager_context(p uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare l private.sphere_production_log; d jsonb; a jsonb; f jsonb; stage text;
 brand text; missing text[]; n int; step text; linked boolean;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.jwt()->>'client_id' is not null
   or not exists(select from public.projects j where j.id=p and private.bound_marketing_manager(j.organization_id,p,auth.uid()))
   then return null; end if;
 select * into l from private.sphere_production_log where project_id=p order by revision desc limit 1;
 stage:=private.sphere_intake_stage(p);
 d:=coalesce(l.draft,'{}');
 select array_agg(k order by k) into missing from unnest(array['name','offers','audience','goal','limits']) k
 where nullif(trim(d#>>array['answers',k]),'') is null
    or coalesce(d#>>array['status',k],'') not in ('Confirmed','Observed','Proposed');
 if coalesce(length(trim(d->>'summary')),0)<20 then missing:=array_append(missing,'team summary');end if;
 if nullif(trim(d->>'approver'),'') is null then missing:=array_append(missing,'decision maker');end if;
 -- Only questionnaire fields. Do not forward raw notes, research, contact or source records.
 select jsonb_object_agg(k,jsonb_build_object('value',left(v,700),'status',left(d#>>array['status',k],24))) into a
 from jsonb_each_text(d->'answers') x(k,v) where k=any(array['name','need','brand','action','limits','offers','search','visuals','website','audience','delivery','marketing','goal']) and nullif(trim(v),'') is not null;
 select jsonb_object_agg(k,left(v,350)) into f from jsonb_each_text(case when jsonb_typeof(d->'foundation')='object' then d->'foundation' else '{}' end) x(k,v)
 where k=any(array['Vision','Mission','Voice','Priority audience','Reasons to believe','Location and market','Offer and positioning']);
 brand:=private.production_brand(p);
 linked:=exists(select from private.work_figma_files where project_id=p);
 select count(*) into n from private.sphere_services((select organization_id from public.projects where id=p)) s
 join public.project_service_scopes sc on sc.project_id=p and sc.service_id=s.service_id and sc.status='active';
 step:=case when stage='discovery' then 'M0 · Complete and save Discovery'
 when stage='plan' and n=0 then 'M1 · Set up services and review the execution plan'
 when stage='plan' then 'M1 · Review the execution plan'
 when not l.decisions?'2' then 'M2 · Review brand strategy and guidelines'
 when not l.decisions?'3' or brand='changed' or l.decisions#>>'{3,brand}' is distinct from brand
 then 'M3 · Review visual identity and Figma assets or documented supplied assets'
 when l.active->'tracks'?'website' and not l.decisions?'4' then 'M4 · Review sitemap and SEO'
 when l.active->'tracks'?'website' and not l.decisions?'5' then 'M5 · Review reference designs'
 else 'Review outstanding work and delivery checks' end;
 return jsonb_build_object('revision',coalesce(l.revision,0),'saved',d?'answers','intake',stage,
   'missing',coalesce(missing,'{}'),'plan_approved',coalesce(l.decisions?'1',false),
   'active_services',n,'next',step,'figma_linked',linked,'brand_source',brand,
   'saved_draft',jsonb_build_object('answers',a,'foundation',f,'summary',left(d->>'summary',1500)));
end;$$;
revoke all on function private.sphere_manager_context(uuid) from public,anon,authenticated,anka_design_only,service_role;

do $patch$
declare src text; old text; replacement text;
begin
 src:=pg_get_functiondef('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure);
 for old,replacement in select * from (values
 ('lanes text[]; knowledge jsonb;', 'lanes text[]; knowledge jsonb; discovery jsonb;'),
 ($a$  if p_action in ('execution','recover') then$a$, $b$
  if not research and (p_kind='workshop_manager' or (not topic and item.manager)) then
    discovery:=private.sphere_manager_context(p_project);
    if discovery is not null then
      stamp:=stamp||jsonb_build_object('discovery',md5(discovery::text));
    end if;
  end if;
  if p_action in ('execution','recover') then$b$),
 ($a$    saved:=public.start_context_chat_human_message$a$,$b$
    if discovery is not null then
      context_data:=context_data||jsonb_build_object('project_discovery',discovery-'saved_draft');
      if length(context_data::text)+length(content)+length((discovery->'saved_draft')::text)<22800 then
        context_data:=context_data||jsonb_build_object('project_discovery',discovery);
      elsif length(context_data::text)+length(content)<20900 then
        context_data:=context_data||jsonb_build_object('discovery_summary_only',discovery#>>'{saved_draft,summary}');
      end if;
    end if;
    saved:=public.start_context_chat_human_message$b$),
 ($a$||E'\nSnapshot: '$a$,$b$||case when discovery is not null then
 ' Use project_discovery for persisted state even if a prior answer or queue disagrees. A saved Discovery draft is a project record. Distinguish it from the approved plan, proposed answers and chat-only ideas. Report the revision and next milestone when relevant. Do not skip gates or imply chat text was saved. Draft excerpts may be incomplete.' else '' end
        ||E'\nSnapshot: '$b$),
 ($a$'participants',participants,'models',models$a$,$b$'discovery',discovery-'saved_draft','participants',participants,'models',models$b$)
 ) p(a,b) loop
   if cardinality(string_to_array(src,old))<>2 then raise exception 'Review workshop context change %',left(old,35);end if;
   src:=replace(src,old,replacement);
 end loop;
 execute src;
end;$patch$;

-- Manager oversight uses the same public work records as the designer. No
-- private designer conversations, drafts, storage paths or new tasks.
do $queue$
declare src text:=pg_get_functiondef('public.my_team_queue()'::regprocedure);
 anchor text:='   result:=result||jsonb_build_array(project);';
begin
 if cardinality(string_to_array(src,anchor))<>2 then raise exception 'Review queue contract';end if;
 execute replace(src,anchor,$add$
   if project->'lanes' ? 'manager' and private.bound_marketing_manager(org,p,actor) then
     project:=project||jsonb_build_object('pipeline',private.sphere_manager_context(p)-'saved_draft',
      'design_queue',coalesce((select jsonb_agg(jsonb_build_object(
       'id',a.id,'title',a.title,'state',a.state,'due',a.due,'assignee',f.full_name,
       'kind',a.kind,'source_id',a.source_id,'source_kind',a.source_kind) order by a.due,a.title,a.id)
       from (
        select t.id,t.title,t.status::text state,t.due_date::date due,t.assigned_to uid,'project_task' kind,d.source_id,d.source_kind
        from public.tasks t left join private.design_assignment_sources d on d.project_id=t.project_id and d.task_id=t.id
        where t.organization_id=org and t.project_id=p and t.department_id='design' and t.archived_at is null
        union all
        select w.id,w.title,w.status::text,w.due_date::date,w.assignee_id,'work_item',null::uuid,null::text
        from public.work_items w where w.organization_id=org and w.project_id=p and w.department_id='design' and w.deleted_at is null
       ) a left join public.profiles f on f.id=a.uid
      ),'[]'::jsonb));
   end if;
$add$||anchor);
end;$queue$;

-- Apply the same milestone order on new approvals and page work. A new
-- direction or identity needs fresh downstream decisions, never a silent pass.
do $ordered$
declare src text; old text; replacement text;
begin
 src:=pg_get_functiondef('public.sphere_production(uuid,text,jsonb)'::regprocedure);
 for old,replacement in select * from (values
 ($a$if m='2' then d:=d-array['3','5','6'];$a$,$b$if m='2' then d:=d-array['3','4','5','6'];$b$),
 ($a$d:=d-array['5','6'];decision:=decision||jsonb_build_object('brand',$a$,$b$d:=d-array['4','5','6'];decision:=decision||jsonb_build_object('brand',$b$),
 ($a$elsif m='4' then$a$, $b$elsif m='4' then
    if not d?'2' or not d?'3' or snapshot->>'brand'='changed' or d#>>'{3,brand}' is distinct from snapshot->>'brand'
     then raise exception 'Approve brand direction and current visual identity before the sitemap and SEO.';end if;$b$)
 ) t(a,b) loop
   if cardinality(string_to_array(src,old))<>2 then raise exception 'Review production contract';end if;
   src:=replace(src,old,replacement);
 end loop;
 execute src;
 src:=pg_get_functiondef('private.production_wait(uuid,text,uuid,boolean)'::regprocedure);
 old:=$a$if web and not d?'4' then$a$;
 if cardinality(string_to_array(src,old))<>2 then raise exception 'Review page dependencies';end if;
 execute replace(src,old,$b$if web and not d?'2' then return 'M2 · Choose the brand direction';end if;
 if web and (not d?'3' or d#>>'{3,brand}' is distinct from private.production_brand(p) or private.production_brand(p)='changed')
   then return 'M3 · Review current visual identity';end if;
 if web and not d?'4' then$b$);
end;$ordered$;
notify pgrst,'reload schema';

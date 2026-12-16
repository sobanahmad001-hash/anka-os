begin;
set local lock_timeout='5s';
-- Append-only planning decisions. All assignments, copy, design, QA and release
-- evidence remain on their original project sources. A draft cannot change gates.
create table private.sphere_production_log(
 project_id uuid references public.projects on delete cascade, revision int not null,
 actor uuid not null, request_id uuid unique not null, operation text not null, fingerprint text not null,
 draft jsonb not null, active jsonb not null, decisions jsonb not null,
 created_at timestamptz not null default clock_timestamp(), primary key(project_id,revision)
);
alter table private.sphere_production_log enable row level security;
revoke all on private.sphere_production_log from public,anon,authenticated,anka_design_only,service_role;

create function private.production_brand(p uuid) returns text language sql stable set search_path='' as $$
 select coalesce((select case when b.file_key=f.file_key and b.source_revision=f.revision and b.file_version=d.file_version
   then b.version::text else 'changed' end from private.delivery_brand b
   left join private.work_figma_files f on f.project_id=p
   left join private.delivery_sources d on d.project_id=p and d.file_key=f.file_key and d.revision=f.revision
   where b.project_id=p order by b.version desc limit 1),'external');
$$;
create function private.production_models(p uuid,models jsonb) returns jsonb language sql stable set search_path='' as $$
 select jsonb_object_agg(b.source_id::text,concat_ws('/',b.version_id,b.approved_design_version)) from private.project_work_briefs b
 where b.project_id=p and b.source_kind='page' and models ? b.source_id::text and b.ready
 and b.approved_version=b.version_id and b.copy_approved_version=b.version_id and b.change_target is null;
$$;
create function private.production_wait(p uuid,k text,c uuid,design boolean default false)
returns text language plpgsql stable set search_path='' as $$
declare r private.sphere_production_log; d jsonb; models jsonb; web boolean; activity boolean;
begin
 select * into r from private.sphere_production_log where project_id=p order by revision desc limit 1;
 if not found or r.active='{}' or k='guideline_general' then return null;end if;
 d:=r.decisions; models:=r.active->'models';
 web:=k='page' and r.active->'tracks' ? 'website';
 activity:=k in ('project_task','engagement_work_item') and r.active->'tracks' ? 'organic'
  and (exists(select from private.marketing_activity_details where project_id=p and record_kind=k and record_id=c)
   or exists(select from private.sphere_plan_items where project_id=p and source_kind=k and source_id=c and item_type='activity'));
 if not (web or activity) then return null; end if;
 if web and not d?'4' then return 'M4 · Review search intent and sitemap'; end if;
 if not d?'2' then return 'M2 · Choose the brand direction';end if;
 if design or activity then
  if not d?'3' or d#>>'{3,brand}' is distinct from private.production_brand(p) or private.production_brand(p)='changed'
   then return 'M3 · Review current visual identity'; end if;
  if web and not models ? c::text and (not d?'5' or d#>'{5,models}' is distinct from private.production_models(p,models))
   then return 'M5 · Review the reference page designs'; end if;
 end if;
 return null;
end;$$;

-- Extend the same blocker consumed by the team queue and write paths.
do $patch$
declare f text:=pg_get_functiondef('private.sphere_blocker(uuid,text,uuid)'::regprocedure);
begin
 f:=replace(f,'prereq record; org uuid;', 'prereq record; org uuid; parent private.design_assignment_sources; waiting text;');
 f:=replace(f,'select depends_kind,depends_id into prereq', $new$
 if p_kind='project_task' then
   select * into parent from private.design_assignment_sources where project_id=p_project and task_id=p_source;
 end if;
 if parent.task_id is not null then
   waiting:=private.production_wait(p_project,parent.source_kind,parent.source_id,true);
   if waiting is null and exists(select from private.sphere_production_log where project_id=p_project and active<>'{}') and exists(select from private.project_work_briefs b where b.project_id=p_project and
       b.source_kind=parent.source_kind and b.source_id=parent.source_id and (not b.ready or b.change_target='copy' or b.copy_approved_version is distinct from b.version_id))
     then waiting:='Review submitted copy before design';end if;
 else
   waiting:=private.production_wait(p_project,p_kind,p_source,false);
 end if;
 if waiting is not null then return jsonb_build_object('title',waiting,'owner','Manager'); end if;
 select depends_kind,depends_id into prereq$new$);
 if strpos(f,'private.production_wait')=0 or strpos(f,'waiting text;')=0 then raise exception 'Unknown dependency function';end if;
 execute f;
end;$patch$;

create function private.production_snapshot(p uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare o uuid; cards jsonb; services jsonb; bstamp text; pages jsonb;
begin
 select organization_id into strict o from public.projects where id=p and archived_at is null;
 select coalesce(jsonb_object_agg(i->>'id',jsonb_build_object('path',i->'path','mode',i->'mode','targets',i->'targets','brief',i->'brief','revision',i->'revision')),'{}')
  into pages from private.website_inventory_rows(o,p)i;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.code,'name',c.name,'scope',sc.id) order by s.code),'[]') into services
  from private.sphere_services(o)s join public.project_service_scopes sc on sc.project_id=p and sc.organization_id=o and sc.service_id=s.service_id and sc.status='active'
  join public.service_catalog c on c.id=sc.service_id;
 bstamp:=private.production_brand(p);
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'kind',s.kind,'title',s.label,'revision',coalesce(a.revision,0),
   'writer',a.assignee,'due',a.due,'priority',a.priority,'version',b.version_id,'ready',b.ready,'copy',coalesce(b.copy_approved_version=b.version_id,false),
   'approved',coalesce(b.approved_version=b.version_id and b.change_target is null,false),'changes',b.change_target,
   'requiresDesign',coalesce((b.detail->>'needs_design')::boolean,t.needs_design,s.kind='page'),
   'type',coalesce(t.item_type,case when s.kind='page' then 'page' when s.kind='guideline_general' then 'brand' else 'activity' end),
   'page',pages->s.id::text,'stage',case when b.approved_version is not null then private.sphere_execution_state(p,s.kind,s.id) end,
   'dependency',private.sphere_blocker(p,s.kind,s.id)->>'title',
   'visualWait',private.production_wait(p,s.kind,s.id,true),
   'delivery',case when s.kind='page' and b.approved_version is not null then private.sphere_delivery_step(p,s.id) end)
   order by s.kind,s.label,s.id),'[]') into cards
  from private.project_work_sources(o,p,true,true) s
  left join private.team_work_plan a on a.project_id=p and a.source_kind=s.kind and a.source_id=s.id
  left join private.project_work_briefs b on b.project_id=p and b.source_kind=s.kind and b.source_id=s.id
  left join private.sphere_plan_items t on t.project_id=p and t.source_kind=s.kind and t.source_id=s.id;
 return jsonb_build_object('project',p,'org',o,'brand',bstamp,'services',services,'cards',cards,
   'guide',(select guide from private.delivery_brand where project_id=p order by version desc limit 1),
   'writers',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'manager',private.bound_marketing_manager(o,p,w.id)) order by w.name,w.id)
    from private.team_copy_owners(o,p) w),'[]'),
   'designers',coalesce((select jsonb_agg(distinct g.user_id) from private.project_design_queue_members g where g.project_id=p),'[]'),
   'brief',(select description from public.projects where id=p),'name',(select name from public.projects where id=p));
end;$$;
do $patch$
declare f text:=pg_get_functiondef('public.sphere_plan(uuid,text,jsonb,uuid)'::regprocedure);
begin
 f:=replace(f,$a$'planned',exists(select from private.team_work_plan$a$,$b$'planned',exists(select from private.project_work_briefs b where b.project_id=p_project and b.source_kind='page' and b.source_id=(r->>'id')::uuid) or exists(select from private.team_work_plan$b$);
 if strpos(f,$a$'planned',exists(select from private.project_work_briefs$a$)=0 then raise exception 'Unknown inventory projection';end if;
 execute f;
end;$patch$;
create function private.production_release(p uuid,c uuid) returns boolean language plpgsql stable set search_path='' as $$
declare r private.sphere_production_log; s jsonb;
begin
 select * into r from private.sphere_production_log where project_id=p order by revision desc limit 1;
 if not found or not coalesce(r.active->'tracks' ? 'website',false) then return true;end if;
 if private.production_wait(p,'page',c,true) is not null or not r.decisions?'5' then return false;end if;
 s:=private.sphere_delivery_step(p,c);
 return coalesce(r.decisions#>>array['6',c::text,'package']=s->>'package' and s->>'approved'='true'
  and (s->>'build' is null or s->>'current'='true') and (s#>>'{site,current}') is distinct from 'false'
  and r.decisions#>>array['6',c::text,'source'] is not distinct from s->>'source',false);
end;$$;
do $patch$
declare f text:=pg_get_functiondef('public.sphere_wordpress_dispatch(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure);
begin
 f:=replace(f,'if private.sphere_page_ready(p_project,', $s$
    if private.production_release(p_project,(item->>'page_id')::uuid) is not true then
     raise exception 'Review this exact page in milestone M6 before release.';end if;
    if private.sphere_page_ready(p_project,$s$);
 if strpos(f,'private.production_release')=0 then raise exception 'Unknown release function';end if;
 execute f;
end;$patch$;

-- Only the deliberately shared summary enters authorized work chats.
do $patch$
declare f text:=pg_get_functiondef('public.sphere_card_context(uuid,text,uuid)'::regprocedure);
begin
 f:=replace(f,$a$return jsonb_build_object('page',page,$a$,$b$return jsonb_build_object(
  'knowledge',(select jsonb_build_object('summary',active->'summary','version',decisions#>'{1,revision}',
   'direction',decisions#>'{2,note}','identity',decisions#>'{3,note}','search',case when p_kind='page' then decisions#>'{4,note}' end,
   'system',case when p_kind='page' then decisions#>'{5,note}' end)
    from private.sphere_production_log where project_id=p_project and active<>'{}' order by revision desc limit 1),
  'page',page,$b$);
 if strpos(f,'sphere_production_log')=0 then raise exception 'Unknown card context';end if;
 execute f;
end;$patch$;

create function public.sphere_production(p_project uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a uuid:=auth.uid(); o uuid; r private.sphere_production_log; old private.sphere_production_log; n integer;
 snapshot jsonb; v jsonb; live jsonb; d jsonb; req uuid; hash text; m text; item jsonb; entry jsonb; model jsonb;
 decision jsonb; note text; k text; c uuid; who uuid; deadline date; stamp text; sources text[]:='{}'; eligible jsonb;
begin
 select organization_id into o from public.projects where id=p_project and archived_at is null;
 if a is null or coalesce(auth.role(),'') not in ('authenticated','anka_design_only') or private.delivery_manager(o,p_project,a) is not true
  then raise insufficient_privilege;end if;
 if p_action is null or p_action not in ('read','draft','activate','assign','decide','batch','copy_batch')
  or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>125000 then raise invalid_parameter_value;end if;
 if p_action<>'read' then
  perform pg_advisory_xact_lock(hashtextextended('production/'||p_project::text,18));
  req:=(p_input->>'request')::uuid;
  hash:=encode(sha256(convert_to(p_action||p_input::text,'UTF8')),'hex');
  select * into old from private.sphere_production_log where request_id=req;
  if found then
   if (old.actor,old.project_id,old.fingerprint) is distinct from (a,p_project,hash) then raise invalid_parameter_value;end if;
   return jsonb_build_object('revision',old.revision,'replay',true);
  end if;
 end if;
 select * into r from private.sphere_production_log where project_id=p_project order by revision desc limit 1;
 n:=coalesce(r.revision,0);
 d:=coalesce(r.decisions,'{}');live:=coalesce(r.active,'{}');v:=coalesce(r.draft,'{}');
 snapshot:=private.production_snapshot(p_project);
 stamp:=encode(sha256(convert_to(snapshot::text,'utf8')),'hex');
 if p_action='read' then
   return snapshot||jsonb_build_object('revision',n,'actor',a,'draft',v,'active',live,'decisions',d,'stamp',stamp,
    'referenceState',private.production_models(p_project,live->'models'),
    'history',coalesce((select jsonb_agg(x order by x.revision desc) from
     (select revision,operation,created_at,actor,case when operation='activate' then active->>'summary' end as summary
      from private.sphere_production_log where project_id=p_project order by revision desc limit 20)x),'[]'));
 end if;
 if req is null or n is distinct from (p_input->>'revision')::int or
  (p_action<>'draft' and stamp is distinct from p_input->>'stamp') then
  raise exception 'Project work changed. Refresh and review the latest version.' using errcode='40001';end if;
 if p_action in ('draft','activate') then
  v:=p_input->'draft';
  if jsonb_typeof(v) is distinct from 'object' or octet_length(v::text)>75000 or
    jsonb_typeof(v->'answers') is distinct from 'object' or jsonb_typeof(v->'models') is distinct from 'array'
    or jsonb_typeof(v->'tracks') is distinct from 'array' or length(v->>'summary')>3000 then raise invalid_parameter_value;end if;
 end if;
 if p_action='activate' then
  if coalesce(length(trim(v->>'summary')),0)<20 or nullif(trim(v->>'approver'),'') is null
   or exists(select from unnest(array['name','offers','audience','goal','limits']) key where nullif(trim(v#>>array['answers',key]),'') is null
     or coalesce(v#>>array['status',key],'') in ('Conflicting','Unknown'))
   or jsonb_array_length(v->'tracks')=0 or exists(select from jsonb_array_elements_text(v->'tracks') t
    where not exists(select from jsonb_array_elements(snapshot->'services') svc where svc->>'id'=t)) then
    raise exception 'Review the business, offer, market, goal, constraints, active scope, approver and team brief.';end if;
  if v->'tracks'?'website' and (jsonb_array_length(v->'models') not between 1 and 2
   or exists(select from jsonb_array_elements_text(v->'models') t where not exists(
    select from jsonb_array_elements(snapshot->'cards') x where x->>'id'=t and x->>'kind'='page'))
   or (select count(distinct t) from jsonb_array_elements_text(v->'models') t)<>jsonb_array_length(v->'models')) then
   raise exception 'Select the current reference pages for this website.';end if;
  if live->'tracks'?'website' and not v->'tracks'?'website' then raise exception 'Keep the existing website release controls.';end if;
  if (v->'summary',v->'models',v->'tracks',v->'answers',v->'foundation') is distinct from
   (live->'summary',live->'models',live->'tracks',live->'answers',live->'foundation') then
   d:='{}';
  end if;
  live:=v;
  d:=d||jsonb_build_object('1',jsonb_build_object('revision',n+1,'actor',a,'at',now()));
 elsif p_action<>'draft' and live='{}' then raise exception 'Activate the reviewed plan first.';end if;
 if p_action in ('activate','assign') then
  if jsonb_typeof(p_input->'items') is distinct from 'array' or jsonb_array_length(p_input->'items')>50 then raise invalid_parameter_value;end if;
  for item in select value from jsonb_array_elements(p_input->'items') order by value->>'id' loop
    k:=item->>'kind'; c:=(item->>'id')::uuid; who:=(item->>'writer')::uuid; deadline:=(item->>'due')::date;
    select x into strict entry from jsonb_array_elements(snapshot->'cards') x where x->>'id'=c::text and x->>'kind'=k;
    if (entry->>'revision')::int<>0 or entry->>'version' is not null or entry->>'writer' is not null
     or entry->>'dependency' is not null or deadline is null or not isfinite(deadline) or who is null
     or not exists(select from private.team_copy_owners(o,p_project) w where w.id=who)
     or (k='page' and not live->'tracks'?'website') or (entry->>'type'='activity' and not live->'tracks'?'organic')
     then raise exception 'Choose only eligible unassigned records, with current writers and deadlines.';end if;
    perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,k,c),0));
    if exists(select from private.project_work_briefs where project_id=p_project and source_kind=k and source_id=c)
     then raise serialization_failure;end if;
    if auth.role()='anka_design_only' then
     perform public.set_team_work_plan(p_project,k,c,who,deadline,'normal',0);
    else
     insert into private.team_work_plan(project_id,source_kind,source_id,assignee,due,priority)
      values(p_project,k,c,who,deadline,'normal');
    end if;
  end loop;
 elsif p_action='decide' then
   m:=p_input->>'milestone'; note:=trim(p_input->>'note');
   if m is null or m not in ('2','3','4','5') or coalesce(length(note),0) not between 6 and 2000 then raise invalid_parameter_value;end if;
   decision:=jsonb_build_object('note',note,'actor',a,'at',now(),'revision',n+1);
   if m='2' then d:=d-array['3','5','6'];
   elsif m='3' then
    if not d?'2' or snapshot->>'brand'='changed' then raise exception 'Review strategy and refresh the Figma guide first.';end if;
    d:=d-array['5','6'];decision:=decision||jsonb_build_object('brand',snapshot->>'brand');
   elsif m='4' then
    if not live->'tracks'?'website' then raise invalid_parameter_value;end if;
    d:=d-array['5','6'];
   else
    model:=private.production_models(p_project,live->'models');
    if not live->'tracks'?'website' or not d?'4' or not d?'3' or d#>>'{3,brand}' is distinct from snapshot->>'brand'
      or model is null or not model ?& array(select jsonb_array_elements_text(live->'models'))
      then raise exception 'Approve the reference work, search plan and current identity first.';end if;
    decision:=decision||jsonb_build_object('models',model);d:=d-'6';
   end if;
   d:=d||jsonb_build_object(m,decision);
 elsif p_action='copy_batch' then
  if jsonb_typeof(p_input->'items') is distinct from 'array' or jsonb_array_length(p_input->'items') not between 1 and 30 then raise invalid_parameter_value;end if;
  for item in select value from jsonb_array_elements(p_input->'items') order by value->>'id' loop
    c:=(item->>'id')::uuid;
    if c::text=any(sources) or not live->'tracks'?'website' then raise invalid_parameter_value;end if;
    perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,'page',c),0));
    entry:=public.project_role_work(p_project,'read','page',c);
    if entry->>'manager' is distinct from 'true' or entry->>'ready' is distinct from 'true'
     or entry->>'change_target' is not null or entry->>'approved' is not null or entry->>'copy_approved'=entry->>'version'
     or entry->>'version' is null or entry->>'version' is distinct from item->>'version'
     or entry#>>'{design,id}' is distinct from item->>'design' or entry#>>'{detail,needs_design}' is distinct from 'true'
     or private.production_wait(p_project,'page',c,true) is not null
     or (entry->>'designer' is null and item->>'designer' is null)
     then raise exception 'Reopen the exact page wording and design assignment.';end if;
    perform public.project_role_work(p_project,'approve_copy','page',c,gen_random_uuid(),(entry->>'version')::uuid,
      jsonb_build_object('design_version',entry#>'{design,id}')||case when entry->>'designer' is null
       then jsonb_build_object('route_to',item->>'designer','require_route',true) else '{}' end);
    sources:=array_append(sources,c::text);
  end loop;
 elsif p_action='batch' then
  if not d?'5' or d#>'{5,models}' is distinct from private.production_models(p_project,live->'models')
   or jsonb_typeof(p_input->'items') is distinct from 'array' or jsonb_array_length(p_input->'items') not between 1 and 30 then raise invalid_parameter_value;end if;
  for item in select value from jsonb_array_elements(p_input->'items') order by value->>'id' loop
   c:=(item->>'id')::uuid;
   perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p_project,'page',c),0));
   select x->'delivery' into strict eligible from jsonb_array_elements(snapshot->'cards') x where x->>'id'=c::text and x->>'kind'='page';
   if c::text=any(sources) or private.production_wait(p_project,'page',c,true) is not null
     or item->>'package' is null or item->>'package' is distinct from eligible->>'package'
     or eligible is distinct from private.sphere_delivery_step(p_project,c)
     or (eligible->>'stage') not in ('qa','release') or eligible->>'approved' is distinct from 'true'
     or eligible->>'accepted' is distinct from 'true' or eligible->>'qa' is distinct from 'true'
     or eligible->>'seoMatches' is distinct from 'true' or eligible#>>'{site,current}'='false'
     or (eligible->>'build' is not null and (eligible->>'current' is distinct from 'true'
       or coalesce(jsonb_array_length(eligible#>'{check,widths}'),0)<>6
       or exists(select from jsonb_array_elements(eligible#>'{check,widths}') w where (w->>'issues')::int>0))) then
     raise exception 'Page changed, held or awaiting draft, SEO or design checks. No batch saved.';end if;
   sources:=array_append(sources,c::text);
   d:=d||jsonb_build_object('6',coalesce(d->'6','{}')||jsonb_build_object(c::text,jsonb_build_object(
     'package',item->>'package','source',eligible->'source','at',now(),'actor',a)));
  end loop;
 end if;
 insert into private.sphere_production_log values(p_project,n+1,a,req,p_action,hash,v,live,d,clock_timestamp());
 return jsonb_build_object('revision',n+1);
end;$$;
revoke all on function private.production_brand(uuid),private.production_models(uuid,jsonb),private.production_wait(uuid,text,uuid,boolean),
 private.production_snapshot(uuid),private.production_release(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
revoke all on function public.sphere_production(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.sphere_production(uuid,text,jsonb) to authenticated,anka_design_only;
notify pgrst,'reload schema';
commit;

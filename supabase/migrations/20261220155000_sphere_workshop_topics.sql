-- Keep the work RPC, ledger and immutable dispatch IDs. A topic is only a
-- grouping of one actor's private questions. It is never an assignment.
do $migration$
declare
  original text; updated text;
  resolver constant text:=$r$  select * into item from private.team_threads(p_project) t
    where (t.kind=p_kind and t.id=p_source)
       or (p_kind in ('design_assignment','project_task') and t.task=p_source);
  if not found then raise insufficient_privilege; end if;$r$;
begin
 select pg_get_functiondef(oid) into strict original from pg_proc
 where oid='public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure
   and prosecdef and md5(prosrc)='f0aafabfa46333a1cb7c19600e2665fb';
 updated:=replace(original,'<<work_rpc>>'||chr(10)||'declare',$d$<<work_rpc>>
declare
  topic boolean:=p_kind in ('workshop_design','workshop_manager','workshop_studio','research_studio','research_manager');
  research boolean:=p_kind in ('research_studio','research_manager');
  lanes text[]; knowledge jsonb;$d$);
 updated:=replace(updated,resolver,$a$
  if topic then
    if actor is null or p_source is null or auth.role() is distinct from 'anka_design_only'
       or auth.jwt()->>'client_id' is not null or p_action is null
       or p_action not in ('topics','read','prepare','execution','recover') then raise insufficient_privilege; end if;
    select r.lanes into lanes from public.my_project_work_roles() r where r.project_id=p_project;
    if not coalesce(case split_part(p_kind,'_',2)
      when 'manager' then 'manager'=any(lanes)
      when 'design' then 'design'=any(lanes)
      when 'studio' then lanes&&array['content','marketing']
    end,false) then raise insufficient_privilege; end if;
    if p_action='topics' then
      return (select coalesce(jsonb_agg(to_jsonb(t) order by t.updated desc),'[]') from (
        select q.source_id as id, max(q.created_at) as updated,
          (array_agg(left(split_part(q.body,E'\n',1),90) order by q.created_at))[1] as title
        from private.team_questions q where q.actor=work_rpc.actor and q.project_id=p_project and q.kind=p_kind
        group by q.source_id order by max(q.created_at) desc limit 50
      ) t);
    end if;
    select p_kind as kind,p_source as id,null::uuid as task,false as can_write_copy,
      p_kind in ('workshop_manager','research_manager') as manager,
      case when research then 'Website research' else 'Private project chat' end as title into item;
    if not research then
      select jsonb_build_object('brief',left(l.active->>'summary',2000),
        'direction',left(l.decisions#>>'{2,note}',1000),'identity',left(l.decisions#>>'{3,note}',1000),
        'search',left(l.decisions#>>'{4,note}',1000),'layout',left(l.decisions#>>'{5,note}',1000))
      into knowledge from private.sphere_production_log l where l.project_id=p_project and l.active<>'{}'
      order by l.revision desc limit 1;
    end if;
  else
$a$||resolver||E'\n  end if;');
 -- Skip all work-specific lookups for an arbitrary private topic UUID.
 updated:=replace(updated,'  if p_action in (''read'',''post'') then','  if not topic and p_action in (''read'',''post'') then');
 updated:=replace(updated,'  -- No general chat history',$a$
  if topic then
    stamp:=jsonb_build_object('context',md5(coalesce(knowledge::text,'')));
    if p_action='prepare' and research and not exists(
       select from public.context_chat_organization_models m where m.id=model and m.organization_id=org and m.model_id='gpt-6.1-sol'
    ) then raise insufficient_privilege; end if;
  else
  -- No general chat history$a$);
 updated:=replace(updated,'  if p_action in (''execution'',''recover'') then',E'  end if;\n  if p_action in (''execution'',''recover'') then');
 updated:=replace(updated,'''prompt'',case when p_action=''execution''', $a$'input',case when research then jsonb_build_object('kind','page_research') end,
      'prompt',case when p_action='execution'$a$);
 -- Web queries use only the text reviewed for public search. Never send project
 -- records, prior turns, attachments or project names implicitly to a search tool.
 updated:=replace(updated,'    saved:=public.start_context_chat_human_message',$a$
    if topic then
      context_data:=jsonb_build_object('project',project_name,'workshop',item.kind,
        'approved_guidance',knowledge,'previous_private_turn',previous_turn);
    end if;
    saved:=public.start_context_chat_human_message$a$);
 updated:=replace(updated,$a$'Advise or draft only.$a$,$a$case when research then content else 'Advise or draft only.$a$);
 updated:=replace(updated,'||content) returning * into question;', '||content end) returning * into question;');
 updated:=replace(updated,'  select coalesce(jsonb_agg(e.value order by e.at_time desc)', $a$
  if topic then
    participants:='[]'; events:='[]'; thread:='[]';
  else
  select coalesce(jsonb_agg(e.value order by e.at_time desc)$a$);
 updated:=replace(updated,'  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at)',E'  end if;\n  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at)');
 if updated=original or strpos(updated,'if topic then')=0 or strpos(updated,'page_research')=0
   or strpos(updated,'content end) returning')=0 then raise exception 'Unknown team conversation contract'; end if;
 execute updated;
end;
$migration$;

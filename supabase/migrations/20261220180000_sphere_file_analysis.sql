-- Consent belongs to one new, actor-private question. Existing files, shared
-- discussions, recoveries and public queries must never initiate analysis.
alter table private.team_questions add column analysis_digest text
  check(analysis_digest ~ '^[0-9a-f]{64}$');

do $migration$
declare original text; updated text;
begin
 select pg_get_functiondef(oid) into strict original from pg_proc
 where oid='public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure
 and prosecdef and md5(prosrc)='b74fcada4a3f32ce78079164c954f80a';
 updated:=replace(original,'  if p_action in (''post'',''prepare'') then',$q$
  if p_input ? 'analysis_digest' then
    if p_action is distinct from 'prepare' or research or auth.role() is distinct from 'anka_design_only'
       or coalesce(p_input->>'analysis_digest','') !~ '^[0-9a-f]{64}$'
       or jsonb_typeof(p_input->'files') is distinct from 'array'
       or jsonb_array_length(p_input->'files') not between 1 and 3
       or (select sum((f->>'bytes')::bigint) from jsonb_array_elements(p_input->'files') f)>10485760
       or not exists(select from public.context_chat_organization_models m
         where m.organization_id=org and m.id=model and m.model_id='gpt-6.1-sol' and m.revoked_at is null)
    then raise invalid_parameter_value;end if;
  end if;
  if p_action in ('post','prepare') then$q$);
 updated:=replace(updated,'      if (question.actor,question.project_id,',$q$
      if question.analysis_digest is distinct from (p_input->>'analysis_digest') then raise unique_violation;end if;
      if (question.actor,question.project_id,$q$);
 updated:=replace(updated,'model_id,message_id,stamp,prompt)','model_id,message_id,stamp,analysis_digest,prompt)');
 updated:=replace(updated,'        case when research then content else',$q$
        p_input->>'analysis_digest',case when research then content else$q$);
 updated:=replace(updated,' No image pixels are provided.',' Only explicitly attached material is available for file analysis.');
 updated:=replace(updated,'''input'',case when research then',$q$
      'analysis',case when p_action='execution' and not research and question.analysis_digest is not null then
          jsonb_build_object('digest',question.analysis_digest,'files',private.workshop_manifest(question.id,false)) end,
      'input',case when research then$q$);
 updated:=replace(updated,'select q.id,private.workshop_manifest','select q.id,q.analysis_digest is not null as analysis_requested,private.workshop_manifest');
 if strpos(updated,'if p_input ? ''analysis_digest''')=0 or strpos(updated,'question.analysis_digest is distinct')=0
    or strpos(updated,'stamp,analysis_digest,prompt')=0 or strpos(updated,'''analysis_digest'',case when research')=0
    or strpos(updated,'private.workshop_manifest(question.id,false)')=0 or strpos(updated,'as analysis_requested')=0
    or strpos(updated,'No image pixels are provided')>0 then raise exception 'Unexpected Workshop contract'; end if;
 execute updated;
end;$migration$;

begin;
set local lock_timeout='5s';

-- Source inspection takes a project share lock. Each of these same-project
-- draft operations also requires the exclusive authorization lock. Take it
-- first, as the paired draft offer already does, to avoid lock upgrades.
do $migration$
declare routine regprocedure; definition text;
 source_read text:='source:=private.website_figma_source(p_org,p_project,p_page,p_version);';
 write_check text:='perform private.website_write_authorized(p_org,p_project);';
 previous_order text:=source_read||E'\n '||write_check;
begin
 foreach routine in array array[
  'private.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
  'public.website_figma_draft_target(uuid,uuid,uuid,uuid)'::regprocedure,
  'public.approve_website_figma_build(uuid,uuid,uuid,uuid,uuid,text,uuid,text)'::regprocedure
 ] loop
  definition:=pg_get_functiondef(routine);
  if strpos(definition,previous_order)=0 then raise exception 'Unrecognized draft authorization order in %',routine; end if;
  execute replace(definition,previous_order,
   'if auth.uid() is null or auth.jwt()->>''client_id'' is not null then raise insufficient_privilege; end if;'||
   E'\n '||write_check||E'\n '||source_read);
 end loop;
 -- Work signed QA reaches the same Figma checker from an outer transaction.
 -- Acquire the project lock before reading the Work card or locking its evidence.
 routine:='public.sphere_delivery_evidence(uuid,text,uuid,text,jsonb)'::regprocedure;
 definition:=pg_get_functiondef(routine);
 source_read:='perform public.project_role_work(p_project,''read'',p_kind,p_card);';
 if strpos(definition,source_read)=0 then raise exception 'Unrecognized Work evidence reader'; end if;
 execute replace(definition,source_read,$lock$
 if p_action='qa' and p_kind='page' and p_input->>'method'='signed_wordpress_draft' then
  select organization_id into org from public.projects where id=p_project and owner_id=actor and archived_at is null;
  if org is null or auth.role() is distinct from 'authenticated' then raise insufficient_privilege; end if;
  perform private.website_write_authorized(org,p_project);
 end if;
 $lock$||source_read);
end;$migration$;

commit;

-- Studio stores a typed timeline and an inventory in the existing private version.
-- The service validates all layer fields. Reuse every original ownership and project check.
do $migration$
declare def text; revised text;
begin
 select pg_get_functiondef(p.oid) into strict def from pg_proc p
 where p.oid='public.project_designer_media(uuid,jsonb)'::regprocedure
 and p.prosecdef and md5(p.prosrc)='8e780b6f247abb1063e29c723614def4';
 revised:=replace(def,$old$if act='save_reel' then$old$,$new$if act='save_reel' then
    if frames->0 ? 'studio' then
      if jsonb_array_length(frames)<>1 or (frames->0)-array['studio','sources']::text[] <> '{}'::jsonb
        or octet_length(frames::text)>49152 or frames#>>'{0,studio,version}' is distinct from '1'
        or jsonb_typeof(frames#>'{0,studio,layers}') is distinct from 'array'
        or jsonb_array_length(frames#>'{0,studio,layers}') not between 1 and 24
        or jsonb_typeof(frames#>'{0,sources}') is distinct from 'array'
        or exists(select from jsonb_array_elements(frames#>'{0,studio,layers}') l
          where coalesce(l->>'ref','')<>'' and l->>'ref' !~ '^file:[0-9a-f]{64}$'
          and not exists(select from jsonb_array_elements(frames#>'{0,sources}') s where s->>'output_id'=l->>'ref'))
        then raise invalid_parameter_value;end if;
      frames:=frames#>'{0,sources}';
    end if;$new$);
 revised:=replace(revised,'jsonb_array_length(frames) not between 1 and 10',
   'jsonb_array_length(frames) not between (case when (p_input#>''{frames,0}'') ? ''studio'' then 0 else 1 end) and 10');
 revised:=replace(revised,'values(rid,proj,p_actor,title_in,frames)', 'values(rid,proj,p_actor,title_in,p_input->''frames'')');
 if strpos(revised,'0,studio,layers')=0 or strpos(revised,'then 0 else 1 end')=0
    or strpos(revised,'values(rid,proj,p_actor,title_in,p_input->''frames'')')=0 then
    raise exception 'Unexpected reel contract';
 end if;
 execute revised;
end;$migration$;

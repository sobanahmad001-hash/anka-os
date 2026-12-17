-- Frame selection for website delivery and private workshops. No approval changes.
-- Old manual choices remain available in Delivery for history, never as current
-- evidence. A suggested pair cannot authorize a build or override a current pin.
create or replace function private.sphere_frame_choice(d private.delivery_sources, page_id uuid)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
 pin jsonb:=d.pins->page_id::text;
 match jsonb:=d.catalog#>array['matches',page_id::text];
 candidate jsonb; status text;
begin
 if d.file_version is null then return jsonb_build_object('status','unavailable');end if;
 if pin->>'version'=d.file_version then
  candidate:=pin;status:='confirmed';
 elsif match->>'version'=d.file_version then
  candidate:=match;status:=case when pin is null then 'automatic' else 'review' end;
 end if;
 if candidate is null or candidate->>'desktop' is null or candidate->>'mobile' is null
    or candidate->>'desktop'=candidate->>'mobile'
    or (select count(distinct f->>'id') from jsonb_array_elements(d.catalog->'frames') f
        where f->>'kind'='website' and f->>'id' in (candidate->>'desktop',candidate->>'mobile'))<>2
    or exists(select from jsonb_each(d.pins-page_id::text) other where
      other.value->>'desktop' in (candidate->>'desktop',candidate->>'mobile') or
      other.value->>'mobile' in (candidate->>'desktop',candidate->>'mobile'))
 then return jsonb_build_object('status','unmatched');end if;
 return jsonb_build_object('status',status,'desktop',candidate->>'desktop','mobile',candidate->>'mobile');
end;$$;

-- Team threads already enforce assignment visibility. Project topics receive a
-- bounded index of their visible pages. Assignment chats see only their own page.
create or replace function private.sphere_workshop_frames(p uuid, page_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare d private.delivery_sources; rows jsonb; total integer;
begin
 select s.* into d from private.delivery_sources s join private.work_figma_files w
   on w.project_id=s.project_id and w.revision=s.revision and w.file_key=s.file_key
   join public.integration_connections c on c.id=w.connection_id and c.status='verified' and c.archived_at is null
   where s.project_id=p;
 if not found then return null;end if;
 if page_id is null then
   with visible as materialized (select distinct on(t.id) t.id,left(t.title,80) title
     from private.team_threads(p) t where t.kind='page' order by t.id,t.title),
   choices as materialized (select id,title,private.sphere_frame_choice(d,id) choice from visible)
   select jsonb_agg(choice||jsonb_build_object('page',title) order by priority,title,id),max(n) into rows,total
   from (select *,count(*) over() n,case choice->>'status' when 'review' then 0 when 'unmatched' then 2 else 1 end priority
    from choices order by priority,title,id limit 32) sub;
 else
   rows:=jsonb_build_array(private.sphere_frame_choice(d,page_id));total:=1;
 end if;
 if rows is null then return null;end if;
 return jsonb_build_object('version',d.file_version,'scanned',d.checked,'pages',rows,'partial',total>32);
end;$$;
revoke all on function private.sphere_frame_choice(private.delivery_sources,uuid),private.sphere_workshop_frames(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

do $patch$
declare sig regprocedure; src text; original text; replacement text;
begin
 for sig,original,replacement in select * from (values
 ('public.sphere_delivery(uuid,text,jsonb)'::regprocedure,
  $a$'source',to_jsonb(d),$a$,
  $b$'source',to_jsonb(d),'frame_choices',(select jsonb_object_agg(x->>'id',private.sphere_frame_choice(d,(x->>'id')::uuid)) from jsonb_array_elements(pages) x),$b$),
 ('public.sphere_card_context(uuid,text,uuid)'::regprocedure,
  $a$match:=coalesce(d.pins->p_source::text,d.catalog->'matches'->p_source::text);
  if match->>'version' is distinct from d.file_version then match:=null;end if;$a$,
  $b$match:=private.sphere_frame_choice(d,p_source);$b$),
 ('public.sphere_card_context(uuid,text,uuid)'::regprocedure,
  $a$'page',page,'frames',match,$a$,
  $b$'page',page,'frame_choice',match,'frames',case when match->>'status' in ('confirmed','automatic')
    then (match-'status')||jsonb_build_object('version',d.file_version) end,$b$),
 ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure,
  $a$knowledge jsonb; discovery jsonb;$a$,
  $b$knowledge jsonb; discovery jsonb; figma_context jsonb;$b$),
 ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure,
  $a$  if p_action in ('execution','recover') then$a$,
  $b$  if not research and (topic or item.kind='page') and auth.role()='anka_design_only' then
    figma_context:=private.sphere_workshop_frames(p_project,case when not topic then item.id end);
    if figma_context is not null then
      stamp:=stamp||jsonb_build_object('figma',md5((figma_context-'scanned')::text));
    end if;
  end if;
  if p_action in ('execution','recover') then$b$),
 ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure,
  $a$    if discovery is not null then
      context_data:=$a$,
  $b$    if figma_context is not null then
      context_data:=context_data||jsonb_build_object('figma_scan',figma_context);
      if length(context_data::text)+length(content)>22200 then
        context_data:=context_data-'previous_private_turn';
      end if;
    end if;
    if discovery is not null then
      context_data:=$b$),
 ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure,
  $a$||E'\nSnapshot: '||context_data::text$a$,
  $b$||case when figma_context is not null then
 ' For website frames use only figma_scan from the latest project scan. Ignore frame IDs in old briefs, messages and previous replies. Confirmed means a manager selected the pair, automatic means a unique match, review means a suggested replacement for an outdated selection. For review, give both suggested IDs and ask a manager to confirm the pair in Website delivery. For unmatched, missing or ambiguous pages request manual selection. Never infer design approval, publication or visual inspection from a match.' else '' end
        ||E'\nSnapshot: '||case when figma_context is null then context_data::text
         else regexp_replace(context_data::text,
          '((?:desktop|mobile|frame|node)(?:[[:space:]#:=·-]|id)*)([0-9]+[:\-][0-9]+)\M',
          '\1[see latest scan]','gi') end$b$),
 ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure,
  $a$'discovery',discovery-'saved_draft','participants'$a$,
  $b$'discovery',discovery-'saved_draft','figma_scan',figma_context,'participants'$b$)
 ) edits(s,a,b) loop
   src:=pg_get_functiondef(sig);
   if strpos(src,replacement)>0 then continue;end if;
   if cardinality(string_to_array(src,original))<>2 then raise exception 'Review function % before patching %',sig,left(original,40);end if;
   execute replace(src,original,replacement);
 end loop;
end;$patch$;
notify pgrst,'reload schema';

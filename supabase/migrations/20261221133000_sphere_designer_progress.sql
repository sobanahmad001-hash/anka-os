-- Called only inside the existing role-filtered queue. No client RPC or new permissions.
create or replace function private.sphere_design_progress(p uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 r private.sphere_production_log;
 d jsonb; models jsonb; refs jsonb; brand text;
 website boolean; identity_ok boolean; refs_ok boolean; batches boolean:=false; verified boolean:=false;
begin
 select * into r from private.sphere_production_log where project_id=p order by revision desc limit 1;
 if not found or not (r.decisions ? '1') or r.active='{}' then
   return jsonb_build_object('revision',coalesce(r.revision,0),'approved',0);
 end if;
 d:=r.decisions;
 website:=coalesce(r.active->'tracks' ? 'website',false);
 brand:=private.production_brand(p);
 identity_ok:=d?'3' and brand is distinct from 'changed' and d#>>'{3,brand}' is not distinct from brand;
 models:=r.active->'models';
 if website and identity_ok and d?'4' and d?'5' and jsonb_array_length(models)>0 then
   refs:=private.production_models(p,models);
   refs_ok:=not exists(select from jsonb_array_elements_text(models) m(id)
      where refs->>m.id is null or refs->>m.id is distinct from d#>>array['5','models',m.id]);
 end if;
 -- Use the same source and package pins as Project Work. Never expose identifiers,
 -- unpublished content, review notes, release history or other people's assignments.
 if refs_ok and d?'6' then
   select coalesce(bool_and(coalesce(c#>>'{delivery,package}' is not null
       and c#>>'{delivery,package}'=d#>>array['6',c->>'id','package']
       and c#>>'{delivery,source}' is not distinct from d#>>array['6',c->>'id','source'],false)),false),
     coalesce(bool_and(coalesce(c->>'stage'='verified' and
       (c#>>'{delivery,build}' is null or c#>>'{delivery,current}'='true'),false)),false)
    into batches,verified
    from jsonb_array_elements(private.production_snapshot(p)->'cards') c where c->>'kind'='page';
   if batches and verified then
     verified:=not exists(select from private.website_publication_targets t
       join private.website_publication_reviews w on w.target_id=t.id
       join private.website_publication_commands a on a.review_id=w.id
       left join private.website_publication_results b on b.command_id=a.id
       where t.project_id=p and (b.outcome is null or b.outcome='unresolved')
        and jsonb_typeof(w.snapshot->'pages')='array' and w.snapshot->'pages'<>'[]'::jsonb);
   end if;
 end if;
 return jsonb_build_object('revision',r.revision,'website',website,'marketing',r.active->'tracks' ? 'organic',
   'approved',case when not d?'2' then 1 when not identity_ok then 2
    when not website or not d?'4' then 3 when refs_ok is not true then 4
    when not batches then 5 when not verified then 6 else 7 end);
end;$$;
revoke all on function private.sphere_design_progress(uuid) from public,anon,authenticated,anka_design_only;

do $patch$
declare
 src text:=pg_get_functiondef('private.sphere_production_queue()'::regprocedure);
 anchor text:=$a$   result:=result||jsonb_build_array(project||jsonb_build_object('cards',cards,'designs',designs,$a$;
 replacement text:=$b$   if project->'lanes' ? 'design' then
     project:=project||jsonb_build_object('design_progress',private.sphere_design_progress(p));
   end if;
$b$||anchor;
begin
 if strpos(src,replacement)>0 then return;end if;
 if cardinality(string_to_array(src,anchor))<>2 then raise exception 'Review sphere production queue before updating designer progress';end if;
 execute replace(src,anchor,replacement);
end;$patch$;

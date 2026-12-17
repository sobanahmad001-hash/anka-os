begin;
set local lock_timeout='5s';

-- Keep the approved file/version as provenance. Only the selected frame
-- fingerprints belong to an approval. Never move the baseline on later scans.
alter table private.delivery_brand add column frame_hashes jsonb;

create function private.selected_brand_hashes(ids jsonb, catalog jsonb)
returns jsonb language sql immutable strict set search_path='' as $$
 select case when count(*) between 1 and 40 and count(distinct id)=count(*)
   and bool_and(coalesce((catalog->'brand_hashes'->>id) ~ '^[0-9a-f]{64}$',false))
   then jsonb_object_agg(id,catalog->'brand_hashes'->>id) end
 from jsonb_array_elements_text(ids) as selected(id)
$$;

create function private.brand_current(g private.delivery_brand,d private.delivery_sources)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(g.project_id=d.project_id and g.file_key=d.file_key and g.source_revision=d.revision
  and case when g.frame_hashes is null then g.file_version=d.file_version
           else g.frame_hashes=private.selected_brand_hashes(g.frames,d.catalog) end,false)
$$;
revoke all on function private.selected_brand_hashes(jsonb,jsonb),
 private.brand_current(private.delivery_brand,private.delivery_sources)
 from public,anon,authenticated,anka_design_only,service_role;

create or replace function private.production_brand(p uuid) returns text language sql stable set search_path='' as $$
 select coalesce((select case when private.brand_current(b,d) then b.version::text else 'changed' end
   from private.delivery_brand b
   left join private.work_figma_files f on f.project_id=p
   left join private.delivery_sources d on d.project_id=p and d.file_key=f.file_key and d.revision=f.revision
   where b.project_id=p order by b.version desc limit 1),'external');
$$;

-- Keep the existing authorization, optimistic concurrency and approval checks.
do $patch$
declare fn text;
begin
 fn:=pg_get_functiondef('public.sphere_delivery(uuid,text,jsonb)'::regprocedure);
 fn:=replace(fn,$a$selected,a,now());$a$,$b$selected,a,now(),private.selected_brand_hashes(selected,d.catalog));$b$);
 fn:=replace(fn,$a$'brand',to_jsonb(g),$a$,$b$'brand',case when g.version is not null then
   to_jsonb(g)||jsonb_build_object('current',private.brand_current(g,d)) end,$b$);
 if strpos(fn,'private.selected_brand_hashes(selected,d.catalog)')=0 or strpos(fn,'private.brand_current(g,d)')=0 then
  raise exception 'Unexpected delivery approval';end if;
 execute fn;

 fn:=pg_get_functiondef('public.sphere_card_context(uuid,text,uuid)'::regprocedure);
 fn:=replace(fn,$a$(g.file_version is distinct from d.file_version or g.source_revision is distinct from d.revision)$a$,
   $b$not private.brand_current(g,d)$b$);
 fn:=replace(fn,$a$to_jsonb(g)-'approved_by'$a$,$b$to_jsonb(g)-'approved_by'-'frame_hashes'$b$);
 if strpos(fn,'not private.brand_current(g,d)')=0 or strpos(fn,'-''frame_hashes''')=0 then raise exception 'Unexpected card context';end if;
 execute fn;

 fn:=pg_get_functiondef('public.sphere_artwork(uuid,text,jsonb)'::regprocedure);
 fn:=replace(fn,'s.file_key=g.file_key and s.file_version=g.file_version and s.revision=g.source_revision','private.brand_current(g,s)');
 if strpos(fn,'private.brand_current(g,s)')=0 then raise exception 'Unexpected artwork gate';end if;
 execute fn;

 -- Scheduled scans need the same legacy version and selection as manual scans.
 fn:=pg_get_functiondef('public.sphere_index_job()'::regprocedure);
 fn:=replace(fn,$a$'actor',w.actor,$a$,$b$'actor',w.actor,
  'brand',(select jsonb_build_object('version',g.version,'file_version',g.file_version,'frames',g.frames,
   'file_key',g.file_key,'source_revision',g.source_revision,'frame_hashes',g.frame_hashes)
   from private.delivery_brand g where g.project_id=w.project_id order by version desc limit 1),$b$);
 if strpos(fn,'g.frame_hashes')=0 then raise exception 'Unexpected index job';end if;
 execute fn;

 -- Only the service scan may backfill a missing baseline. Match the project,
 -- binding, approval and exact historical version under the existing lock.
 fn:=pg_get_functiondef('public.sphere_save_index(uuid,uuid,uuid,bigint,text,text,jsonb,integer)'::regprocedure);
 fn:=replace(fn,$a$insert into private.delivery_sources as d$a$,$b$
 update private.delivery_brand g
 set frame_hashes=private.selected_brand_hashes(g.frames,
   case when g.file_version=ver then idx else idx->'baseline' end)
 where g.project_id=p and g.file_key=file_id and g.source_revision=rev and g.frame_hashes is null
   and g.version=(select max(b.version) from private.delivery_brand b where b.project_id=p)
   and (g.file_version=ver or (g.file_version=idx#>>'{baseline,version}' and g.version::text=idx#>>'{baseline,approval}'));
 idx:=idx-'baseline';
 insert into private.delivery_sources as d$b$);
 if strpos(fn,'private.selected_brand_hashes(g.frames')=0 then raise exception 'Unexpected index writer';end if;
 execute fn;
end;$patch$;
notify pgrst,'reload schema';
commit;

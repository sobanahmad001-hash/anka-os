-- No live project writes. Exercise the predicate shared by M3, cards and artwork.
begin;
do $test$
declare
 g private.delivery_brand;
 d private.delivery_sources;
begin
 g.project_id:=gen_random_uuid();g.file_key:='file';g.source_revision:=3;g.file_version:='a';
 g.frames:='["1:1","1:2"]';
 d.project_id:=g.project_id;d.file_key:=g.file_key;d.revision:=3;d.file_version:='a';
 d.catalog:=jsonb_build_object('brand_hashes',jsonb_build_object('1:1',repeat('a',64),'1:2',repeat('b',64),'1:3',repeat('c',64)));
 if not private.brand_current(g,d) then raise exception 'Legacy same version';end if;
 d.file_version:='b';
 if private.brand_current(g,d) then raise exception 'Unverified legacy approval';end if;
 g.frame_hashes:=private.selected_brand_hashes(g.frames,d.catalog);
 d.catalog:=d.catalog#-'{brand_hashes,1:3}';
 if not private.brand_current(g,d) then raise exception 'Unrelated change';end if;
 d.revision:=4;
 if private.brand_current(g,d) then raise exception 'Rebound source';end if;
 d.revision:=3;d.file_key:='other';
 if private.brand_current(g,d) then raise exception 'Different file';end if;
 d.file_key:=g.file_key;
 d.catalog:=jsonb_set(d.catalog,'{brand_hashes,1:2}',to_jsonb(repeat('d',64)));
 if private.brand_current(g,d) then raise exception 'Selected frame changed';end if;
 d.catalog:=d.catalog#-'{brand_hashes,1:2}';
 if private.brand_current(g,d) then raise exception 'Selected frame removed';end if;
 d.catalog:='{}';
 if private.brand_current(g,d) then raise exception 'Fingerprints missing';end if;
end;$test$;
rollback;

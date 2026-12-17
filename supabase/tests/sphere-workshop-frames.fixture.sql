-- A suggested replacement is never treated as a manager confirmation.
begin;
do $check$
declare
 p uuid:=gen_random_uuid(); d private.delivery_sources; suggestion jsonb; choice jsonb;
begin
 d.file_version:='latest';
 suggestion:='{"desktop":"5:6","mobile":"7:8","version":"latest"}';
 d.catalog:=jsonb_build_object('frames','[{"id":"1:2","kind":"website"},{"id":"3:4","kind":"website"},{"id":"5:6","kind":"website"},{"id":"7:8","kind":"website"}]'::jsonb,'matches',jsonb_build_object(p::text,suggestion));
 d.pins:='{}';
 if private.sphere_frame_choice(d,p)->>'status' is distinct from 'automatic' then raise exception 'Missing unambiguous match';end if;
 d.pins:=jsonb_build_object(p::text,'{"desktop":"1:2","mobile":"3:4","version":"old"}'::jsonb);
 choice:=private.sphere_frame_choice(d,p);
 if choice is distinct from '{"status":"review","desktop":"5:6","mobile":"7:8"}'::jsonb then raise exception 'Stale manual selection';end if;
 d.pins:=jsonb_set(d.pins,array[p::text,'version'],'"latest"');
 choice:=private.sphere_frame_choice(d,p);
 if choice is distinct from '{"status":"confirmed","desktop":"1:2","mobile":"3:4"}'::jsonb then raise exception 'Current manager selection lost';end if;
 d.pins:=jsonb_build_object(gen_random_uuid()::text,suggestion);
 if private.sphere_frame_choice(d,p)->>'status' is distinct from 'unmatched' then raise exception 'Duplicate mapping';end if;
 d.pins:='{}';
 d.catalog:=jsonb_set(d.catalog,'{frames,2,kind}','"brand"');
 if private.sphere_frame_choice(d,p)->>'status' is distinct from 'unmatched' then raise exception 'Brand frame mapped to page';end if;
 d.catalog:=d.catalog-'matches';
 if private.sphere_frame_choice(d,p)->>'status' is distinct from 'unmatched' then raise exception 'Unmatched page';end if;
end;$check$;
rollback;

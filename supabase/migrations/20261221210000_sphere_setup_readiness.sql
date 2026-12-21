-- Preserve the reviewed setup transaction, grants, and all non-timezone checks.
-- pg_timezone_names computes offsets for the entire catalogue on each invocation.
-- Check the common project zones once at installation. CASE guarantees that only
-- other zone names require the original, case-insensitive catalogue lookup.
do $patch$
declare
  fn text;
  needle text := $q$not exists(select 1 from pg_catalog.pg_timezone_names() t where lower(t.name)=lower(p_line->>'timezone'))$q$;
  replacement text;
begin
  if (select count(*) from pg_catalog.pg_timezone_names() where name in ('Asia/Karachi','UTC')) <> 2 then
    raise exception 'Expected project time zones are missing';
  end if;
  fn := pg_get_functiondef('private.review_setup_line_metadata(jsonb,jsonb,jsonb,text)'::regprocedure);
  replacement := $q$(case when p_line->>'timezone' in ('Asia/Karachi','UTC') then false else $q$ || needle || ' end)';
  if strpos(fn,needle)=0 or strpos(fn,replacement)>0 then raise exception 'Unexpected setup validator'; end if;
  execute replace(fn,needle,replacement);

  -- A SELECT INTO with no scan can leave a composite with all-null attributes.
  -- Do not send a phantom source to any consumer of the delivery RPC.
  fn := pg_get_functiondef('public.sphere_delivery(uuid,text,jsonb)'::regprocedure);
  needle := $q$'source',to_jsonb(d)$q$;
  if strpos(fn,needle)=0 then raise exception 'Unexpected delivery response'; end if;
  execute replace(fn,needle,$q$'source',case when d.project_id is not null then to_jsonb(d) end$q$);
end
$patch$;

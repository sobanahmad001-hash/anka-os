-- Let existing Sphere sessions reach the Figma artwork RPC.
-- sphere_artwork remains responsible for project, contributor and manager checks.
do $patch$
declare
  src text := pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
  anchor constant text := '''/rpc/sphere_delivery''';
begin
  if strpos(src, '''/rpc/sphere_artwork''') > 0 then return; end if;
  if array_length(string_to_array(src, anchor),1) is distinct from 2
     or strpos(src, 'anka_design_only') = 0 then
    raise exception 'Unexpected Sphere route guard';
  end if;
  execute replace(src, anchor, anchor || ',''/rpc/sphere_artwork''');
end;
$patch$;

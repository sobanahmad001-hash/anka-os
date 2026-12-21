do $test$
declare
  leaf jsonb := '{"business_group_version":1,"business_groups":["website"]}';
  line jsonb := '{"catalogue_version":1,"service_group":"website","start_date":"2026-12-21","target_date":null,"generation_horizon":null,"scope_statement":"Test","exclusions":""}';
  zone text;
  d private.delivery_sources;
begin
  select * into d from private.delivery_sources where false;
  if (case when d.project_id is not null then to_jsonb(d) end) is not null then raise exception 'phantom source'; end if;
  foreach zone in array array['Asia/Karachi','UTC','Europe/London','asia/karachi'] loop
    line := line || jsonb_build_object('timezone',zone);
    if private.review_setup_line_metadata(line,leaf,'2','once') is distinct from line then raise exception 'Changed zone %',zone; end if;
  end loop;
  begin
    perform private.review_setup_line_metadata(line||'{"timezone":"Asia/InvalidCity"}',leaf,'2','once');
    raise exception 'Unknown zone accepted';
  exception when invalid_parameter_value then null;
  end;
end
$test$;

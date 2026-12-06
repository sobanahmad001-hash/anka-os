begin;
set local lock_timeout='5s';

-- Each frozen brief carries its own immutable authorization and one-use receipt.
alter table private.moodboard_image_pilot_grants
 drop constraint moodboard_image_pilot_grants_project_id_key,
 add constraint moodboard_image_pilot_project_version_key unique (project_id, brief_version_id);

do $migration$
declare
 definition text;
 old_fragment text;
 new_fragment text;
begin
 definition:=pg_get_functiondef('private.moodboard_image_pilot_id(uuid,uuid,jsonb)'::regprocedure);
 old_fragment:=$settings$p_request->'settings' is distinct from '{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb$settings$;
 new_fragment:=$settings$p_request->'settings' is distinct from
  (case when p_request->>'creative_brief_version_id'='b7a97c49-f3b7-41b5-9094-51423946950e' then '{"aspect_ratio":"1:1","rendering_speed":"DEFAULT"}'::jsonb else '{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb end)$settings$;
 if strpos(definition,old_fragment)=0 then raise exception 'Original grant settings changed'; end if;
 execute replace(definition,old_fragment,new_fragment);

 definition:=pg_get_functiondef('public.authorize_moodboard_image_pilot(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,text)'::regprocedure);
 old_fragment:=$settings$'settings','{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb$settings$;
 new_fragment:=$settings$'settings',case when p_version='b7a97c49-f3b7-41b5-9094-51423946950e'::uuid then '{"aspect_ratio":"1:1","rendering_speed":"DEFAULT"}'::jsonb else '{"aspect_ratio":"16:9","rendering_speed":"DEFAULT"}'::jsonb end$settings$;
 if strpos(definition,old_fragment)=0 then raise exception 'Original authorization settings changed'; end if;
 definition:=replace(definition,old_fragment,new_fragment);
 old_fragment:='select * into existing from private.moodboard_image_pilot_grants where project_id=p_project;';
 if strpos(definition, old_fragment)=0 then raise exception 'Original grant lookup changed'; end if;
 definition:=replace(definition,old_fragment,
  'select * into existing from private.moodboard_image_pilot_grants where project_id=p_project and brief_version_id=p_version;');
 old_fragment:='insert into private.moodboard_image_pilot_grants(';
 -- authorize_moodboard_image_pilot already serializes this decision on the project row.
 new_fragment:=$grants$
 if exists(select 1 from private.moodboard_image_pilot_grants where project_id=p_project)
  and (p_card <> '797f0863-82fb-43e9-b01a-6dd9113d054f'::uuid or p_version <> 'b7a97c49-f3b7-41b5-9094-51423946950e'::uuid) then
  raise exception 'Second image requires the approved warm courtyard brief';
 end if;
 if (select count(*) from private.moodboard_image_pilot_grants where project_id=p_project)>=2 then
  raise exception 'The second image was already authorized';
 end if;
 if exists (
  select 1 from private.moodboard_image_pilot_grants g
  where g.project_id=p_project and g.expires_at>clock_timestamp()
   and not exists (select 1 from private.moodboard_image_pilot_uses u where u.grant_id=g.id)
 ) then raise exception 'Recover the outstanding project authorization'; end if;
 insert into private.moodboard_image_pilot_grants(
$grants$;
 if strpos(definition, old_fragment)=0 then raise exception 'Original grant insertion changed'; end if;
 execute replace(definition,old_fragment,new_fragment);

 definition:=pg_get_functiondef('private.reserve_design_media_test_budget()'::regprocedure);
 old_fragment:='new.max_cost_microusd>2000000';
 if strpos(definition,old_fragment)=0 then raise exception 'Original grant reservation cap changed'; end if;
 execute replace(definition,old_fragment,$cap$new.max_cost_microusd>2000000 or (job.request->>'creative_brief_version_id'='b7a97c49-f3b7-41b5-9094-51423946950e' and new.max_cost_microusd>30000)$cap$);

 definition:=pg_get_functiondef('public.read_design_media_readiness(uuid,uuid,jsonb)'::regprocedure);
 old_fragment:='row.unit_max_charge_microusd>2000000';
 if strpos(definition,old_fragment)=0 then raise exception 'Original grant readiness cap changed'; end if;
 execute replace(definition,old_fragment,$cap$row.unit_max_charge_microusd>2000000 or (p_request->>'creative_brief_version_id'='b7a97c49-f3b7-41b5-9094-51423946950e' and row.unit_max_charge_microusd>30000)$cap$);
end;
$migration$;
notify pgrst,'reload schema';
commit;

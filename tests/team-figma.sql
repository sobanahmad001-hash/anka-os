-- Reuse the designer's stored pair and the writer's submitted homepage.
do $$
declare
 p uuid:=md5('Joined')::uuid; org uuid:=md5('org')::uuid; page uuid:=md5('page')::uuid;
 design uuid; copy uuid; proof jsonb; source jsonb; saved uuid:=gen_random_uuid(); invalid jsonb;
begin
 select version_id into strict copy from private.project_work_briefs where project_id=p and source_id=page;
 select v.version_id into strict design from private.design_card_versions v join private.design_page_frame_pairs fp using(version_id)
  where v.card_id=current_setting('fixture.source_task')::uuid and fp.mobile_url is not null order by v.version_id limit 1;
 insert into private.project_team_design_inputs values(design,copy);
 update private.project_work_briefs set approved_version=copy,copy_approved_version=copy,approved_design_version=design
  where project_id=p and source_id=page;
 select private.team_figma_selection(b) into proof from private.project_work_briefs b where project_id=p and source_id=page;
 if proof->>'desktop_id' is distinct from '36:822' or proof->>'mobile_id' is distinct from '36:1100' or proof->>'file_key' is distinct from 'Example'
   or proof->>'version_id' is distinct from design::text then raise exception 'Incorrect approved frame pair %',proof; end if;
 source:=(proof-'status'-'version_id')||jsonb_build_object('content',jsonb_build_object('version_id',copy,'design_version_id',design,
   'checksum',encode(extensions.digest('Homepage text','sha256'),'hex')));
 perform private.verify_team_figma_source(p,page,source);
 perform private.verify_team_figma_source(p,gen_random_uuid(),'{}');
 foreach invalid in array array[source-'content',source||'{"file_key":"other"}'::jsonb,source||'{"mobile_id":"1:2"}'::jsonb,
  jsonb_set(source,'{content,checksum}','"wrong"'),jsonb_set(source,'{content,design_version_id}',to_jsonb(gen_random_uuid()))] loop
  begin
    insert into private.project_shared_chat_messages(organization_id,project_id,channel,evidence)
      values(org,p,'website',jsonb_build_object('action','website_figma_build','page_id',page,'build',jsonb_build_object('source',invalid)));
    raise exception 'Mismatched mapping was saved';
  exception when serialization_failure then null; end;
 end loop;
 insert into private.project_shared_chat_messages(id,organization_id,project_id,channel,evidence)
  values(saved,org,p,'website',jsonb_build_object('action','website_figma_build','page_id',page,'build',jsonb_build_object('source',source)));
 perform private.website_figma_source(org,p,page,saved);
 update private.project_work_briefs set approved_design_version=null where project_id=p and source_id=page;
 begin
   perform private.website_figma_source(org,p,page,saved);
   raise exception 'Draft allowed after review was invalidated';
 exception when serialization_failure then null; end;
end;$$;

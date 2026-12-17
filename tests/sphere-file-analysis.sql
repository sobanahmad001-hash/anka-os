-- Run after sphere-workshop.sql in an isolated portfolio fixture.
select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid;s uuid:=md5('page')::uuid; who text:=md5('both')::uuid::text;
 object_path text:=concat_ws('/',p,who,'prepare',gen_random_uuid()); args jsonb; job jsonb; info jsonb;
begin
 insert into storage.objects values('sphere-workshop-files',object_path,'{"size":440}',who);
 info:=public.team_work_collaboration(p,'workshop_studio',s);
 args:=jsonb_build_object('id',gen_random_uuid(),'model',md5('model')::uuid,'stamp',info->'stamp','body','Review this image',
   'analysis_digest',repeat('a',64),'files',jsonb_build_array(jsonb_build_object('name','design.jpg','bytes',440,'path',object_path)));
 begin perform public.team_work_collaboration(p,'research_studio',s,'prepare',args);raise exception 'Web research';exception when invalid_parameter_value then null;end;
 begin perform public.team_work_collaboration(p,'page',s,'post',args);raise exception 'Shared post';exception when invalid_parameter_value then null;end;
 begin perform public.team_work_collaboration(p,'page',s,'prepare',args-'files');raise exception 'Missing file';exception when invalid_parameter_value then null;end;
 job:=public.team_work_collaboration(p,'workshop_studio',s,'prepare',args);
 if public.team_work_collaboration(p,'workshop_studio',s,'execution',job)#>>'{analysis,files,0,path}' is distinct from object_path
   or public.team_work_collaboration(p,'workshop_studio',s,'recover',job)->>'analysis' is not null
   or public.team_work_collaboration(p,'workshop_studio',s)#>>'{questions,-1,analysis_requested}' is distinct from 'true'
 then raise exception 'Wrong dispatch';end if;
 begin perform public.team_work_collaboration(p,'workshop_studio',s,'prepare',args-'analysis_digest');raise exception 'Changed retry';exception when unique_violation then null;end;
end;$$;
reset role;

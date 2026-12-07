do $$
declare org uuid:='00000000-0000-4000-8000-000000000001';project uuid:='00000000-0000-4000-8000-000000000002';eng uuid:='00000000-0000-4000-8000-000000000003';svc uuid:='00000000-0000-4000-8000-000000000004';campaign uuid:='00000000-0000-4000-8000-000000000006';actor uuid:='00000000-0000-4000-8000-000000000007';job uuid:='00000000-0000-4000-8000-000000000008';request uuid:='00000000-0000-4000-8000-000000000019';frames jsonb;first jsonb;again jsonb;bad jsonb;
begin
 perform set_config('qa.actor',actor::text,true);perform set_config('qa.allowed','yes',true);perform set_config('qa.design','yes',true);
 update private.design_media_generation_jobs set output_manifest=output_manifest||jsonb_build_array(jsonb_build_object('id','movie','checksum',repeat('c',64),'mime_type','video/mp4')) where id=job;
 frames:=jsonb_build_array(jsonb_build_object('job_id',job,'output_id','one','checksum',repeat('a',64),'aspect','9:16','fit','cover','duration_ms',2000,'start_ms',0,'caption','First'),jsonb_build_object('job_id',job,'output_id','movie','checksum',repeat('c',64),'aspect','9:16','fit','contain','duration_ms',3000,'start_ms',1000,'caption','Second'));
 first:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Reel','reel',frames,1000);
 again:=public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Reel','reel',frames,1000);
 if first<>again or (select count(*) from private.marketing_creative_compositions where id=request)<>1 then raise exception 'duplicate reel';end if;
 if not exists(select 1 from jsonb_array_elements(public.list_marketing_creative_compositions(org,project)) row where row->>'id'=request::text and row->'frames'=frames) then raise exception 'reel reopen changed';end if;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Reel','reel',jsonb_set(frames,'{0,caption}','"Changed"'),1000);raise exception 'altered retry accepted';exception when invalid_parameter_value then null;end;
 foreach bad in array array[jsonb_set(frames,'{0,aspect}','"4:3"'),jsonb_set(frames,'{0,duration_ms}','10001'),jsonb_set(frames,'{0,start_ms}','-1'),jsonb_set(frames,'{0,caption}','null'),jsonb_set(frames,'{1,aspect}','"1:1"')] loop
  begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Reel','reel',bad,1000);raise exception 'bad reel settings accepted';exception when invalid_parameter_value then null;end;
 end loop;
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,job,request,'Reel','reel',frames,1000);raise exception 'foreign campaign accepted';exception when insufficient_privilege then null;end;
 perform set_config('qa.design','no',true);
 begin perform public.save_marketing_creative_composition(org,project,eng,svc,campaign,request,'Reel','reel',frames,1000);raise exception 'revoked reel retry accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS reel: mixed originals, recipe reopen, identical retry one record, changed retry, invalid timing/aspect/caption, campaign and revoked Design';
end;$$;

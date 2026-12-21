select set_config('fixture.uid',md5('both')::uuid::text,true),set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $$declare p uuid:=md5('Joined')::uuid; body jsonb:='{"objective":"Grow","activities":"Brief","indicator":"qualified replies","lead":"Marketing"}'; req uuid:=gen_random_uuid(); r jsonb;
begin
 begin
  perform public.team_work_collaboration(p,'project_task',gen_random_uuid(),'prepare','{}');
  raise exception 'AI call reached';
 exception when insufficient_privilege then
  if sqlerrm<>'AI workshop generation is disabled for the team.' then raise;end if;
 end;
 perform set_config('request.path','/rpc/sphere_channel_review',true);
 perform public.hybrid_oauth_api_guard();
 r:=public.sphere_channel_review(p,'social','propose',body,0,req);
 if r->>'revision' is distinct from '1' then raise exception 'missing proposal';end if;
 perform public.sphere_channel_review(p,'social','propose',body,0,req);
 begin perform public.sphere_channel_review(p,'social','approve','{}',1,gen_random_uuid());raise exception 'self approval';exception when insufficient_privilege then null;end;
 begin perform public.sphere_channel_review(gen_random_uuid());raise exception 'wrong project';exception when insufficient_privilege then null;end;
 begin perform public.sphere_channel_review(p,'social','propose',body,0,gen_random_uuid());raise exception 'stale';exception when serialization_failure then null;end;
end;$$;
reset role;
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
do $$declare p uuid:=md5('Joined')::uuid; r jsonb;
begin
 if public.sphere_owner_reviews(md5('org')::uuid)#>>'{0,channel}' is distinct from 'social' then raise exception 'Missing review';end if;
 begin perform public.sphere_owner_reviews(gen_random_uuid());raise exception 'Wrong org';exception when insufficient_privilege then null;end;
 r:=public.sphere_channel_review(p,'social','approve','{}',1,gen_random_uuid());
 if r->'pending'<>'[]'::jsonb or public.sphere_owner_reviews(md5('org')::uuid)<>'[]'::jsonb then raise exception 'Review not cleared';end if;
 if r#>>'{approved,objective}' is distinct from 'Grow' then raise exception 'approval not retained';end if;
 r:=public.sphere_channel_review(p,'social','propose',r->'approved',2,gen_random_uuid());
 if r#>>'{approved,objective}' is distinct from 'Grow' or r->>'revision'<>'3' then raise exception 'lost approval';end if;
end;$$;

-- Disposable combined release fixture. No HTTP calls, keys, accounts or paid APIs.
create schema net;
create table net.requests(id bigint generated always as identity, payload jsonb);
create function net.http_post(url text,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$
  insert into net.requests(payload) values(body) returning id
$$;

create function public.project_designer_media(uuid,jsonb) returns jsonb language sql as $$select jsonb_build_object('org',md5('org')::uuid,'job_id',$2->>'job_id','operation_key',md5('operation')::uuid)$$;
do $$
declare j uuid:=gen_random_uuid(); p uuid:=md5('Joined')::uuid; actor uuid:=md5('designer')::uuid; q uuid:=gen_random_uuid(); op uuid:=md5('operation')::uuid; token_ uuid;
begin
 insert into private.design_media_generation_jobs values(j,actor,md5('org')::uuid,op,q,now(),'provider_pending','{}');
 insert into private.project_designer_selections values(actor,p,op,q,now());
 if private.sphere_media_tick(repeat('a',20))<>1 then raise exception 'No check';end if;
 if private.sphere_media_tick(repeat('a',20))<>0 then raise exception 'Duplicate';end if;
 select token into token_ from private.sphere_media_checks where job_id=j;
 perform set_config('fixture.role','service_role',true);
 begin perform public.sphere_media_claim(j,gen_random_uuid());raise exception 'Wrong token';exception when insufficient_privilege then null;end;
 if public.sphere_media_claim(j,token_)->>'actor' is distinct from actor::text then raise exception 'Wrong owner';end if;
 begin perform public.sphere_media_claim(j,token_);raise exception 'Replay';exception when insufficient_privilege then null;end;
end;$$;

-- Run inside the disposable Sales fixture. Substitute only the board's phone check.
create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
create function public.sales_checked_phone(target uuid) returns text language plpgsql as $$
begin
 if right(target::text,1)='3' then raise exception 'Calling unavailable'; end if;
 return (select details->>'phone' from public.sales_records where id=target);
end $$;
\ir ../../supabase/migrations/20261217222554_sales_voice_pilot.sql
\ir ../../supabase/migrations/20261220181000_sales_communications.sql
\ir ../../supabase/migrations/20261221232000_sales_telnyx_access.sql

do $$
declare org uuid='10000000-0000-4000-8000-000000000001';
 rep uuid='20000000-0000-4000-8000-000000000001';
 mgr uuid='20000000-0000-4000-8000-000000000003';
 owner_user uuid='20000000-0000-4000-8000-000000000004';
 reader uuid='20000000-0000-4000-8000-000000000006';
 contact uuid='30000000-0000-4000-8000-000000000005';
begin
 insert into sales_private.voice_route(org,agent,enabled) values(org,rep,true);
 perform set_config('request.jwt.claim.sub',rep::text,true);
 perform public.fixture_assert(public.sales_voice_route(org,contact)->>'provider'='Telnyx','rep own contact');
 perform public.fixture_assert(public.sales_voice_route(org,'30000000-0000-4000-8000-000000000002') is null,'rep crossed ownership');
 perform set_config('request.jwt.claim.sub',mgr::text,true);
 perform public.fixture_assert(public.sales_voice_route(org,contact)->>'destination'='+12025550105','manager team contact');
 perform public.fixture_assert(public.sales_voice_route(org,'30000000-0000-4000-8000-000000000004') is null,'manager crossed organization');
 perform public.fixture_error($q$select public.sales_voice_route('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003')$q$,'Calling unavailable');
 perform public.fixture_assert(public.sales_voice_endpoint(org,mgr) is not null,'first device');
 perform public.sales_voice_endpoint(org,mgr,'fixture','manager');
 perform public.fixture_assert(public.sales_voice_endpoint(org,mgr,'other','other')->>'credential'='fixture','device overwritten');
 perform public.fixture_assert(public.sales_voice_endpoint(org,rep)->>'credential' is null,'device leaked');
 update sales_private.invitations set access_level='paused' where user_id=mgr;
 perform public.fixture_assert(public.sales_voice_route(org) is null and public.sales_voice_endpoint(org,mgr) is null,'paused manager');
 perform set_config('request.jwt.claim.sub',reader::text,true);
 perform public.fixture_assert(public.sales_voice_route(org) is null and public.sales_voice_endpoint(org,reader) is null,'read-only access');
 perform set_config('request.jwt.claim.sub',owner_user::text,true);
 perform public.fixture_assert(public.sales_voice_route(org,contact)->>'provider'='Telnyx','admin team contact');
 perform public.fixture_assert((select owner_id=rep from public.sales_records where id=contact),'ownership changed');
 update sales_private.voice_route set enabled=false;
 perform public.fixture_assert(public.sales_voice_route(org) is null,'organization switch');
 perform public.fixture_assert(not has_function_privilege('anka_sales_only','public.sales_voice_endpoint(uuid,uuid,text,text)','execute'),'client access to credentials');
end $$;

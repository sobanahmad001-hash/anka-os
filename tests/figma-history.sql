-- Run with psql -X -v ON_ERROR_STOP=1 -f tests/figma-history.sql on an empty disposable database.
create schema private;
create schema auth;
do $$declare r text;begin foreach r in array array['anon','authenticated','service_role','anka_design_only'] loop
 if not exists(select from pg_roles where rolname=r) then execute format('create role %I',r);end if;
end loop;end$$;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('test.jwt',true),'')::jsonb,'{}')$$;
create function private.project_shared_chat_access(o uuid,p uuid,c text) returns void language plpgsql as $$begin
 if o<>md5('org')::uuid or p<>md5('project')::uuid or c<>'website' then raise insufficient_privilege;end if;
end$$;
create function private.website_read_authorized(o uuid,p uuid) returns void language sql as $$select null::void$$;
create function private.work_asset_card(o uuid,p uuid,k text,c uuid,w boolean) returns void language plpgsql as $$begin
 if k<>'page' or c not in(md5('home')::uuid,md5('about')::uuid) or w then raise insufficient_privilege;end if;
end$$;
create table private.project_shared_chat_messages(id uuid primary key,organization_id uuid,project_id uuid,
 author_id uuid,created_at timestamptz default now(),channel text,evidence jsonb);
create function pg_temp.fixture_row(i text,p text,a text) returns void language sql as $$
 insert into private.project_shared_chat_messages(id,organization_id,project_id,author_id,created_at,channel,evidence)
 values(md5(i)::uuid,md5('org')::uuid,md5('project')::uuid,md5('owner')::uuid,now(),'website',
 jsonb_build_object('action',a,'page_id',md5(p)::uuid,'checksum',repeat('a',64),'version_id',md5('source')::uuid,
 'build',jsonb_build_object('source',jsonb_build_object('file_version','123'),'image',repeat('plate',360000))))
$$;
select pg_temp.fixture_row('v1','home','website_figma_build');
select pg_temp.fixture_row('v2','home','website_figma_build');
select pg_temp.fixture_row('other','about','website_figma_build');
select pg_temp.fixture_row('noise','home','unrelated');
\ir ../supabase/migrations/20261218091200_website_figma_history.sql
select pg_temp.fixture_row('approval','home','website_figma_build_approval');
select pg_temp.fixture_row('receipt','about','website_figma_build_receipt');
do $$declare o uuid:=md5('org')::uuid;p uuid:=md5('project')::uuid;h uuid:=md5('home')::uuid;rows jsonb; n int;
begin
 perform set_config('test.user_id',md5('owner')::uuid::text,true);
 rows:=public.website_figma_history(o,p,h);
 if jsonb_array_length(rows)<>3 or length(rows::text)>2048 or exists(select from jsonb_array_elements(rows) r where r#>>'{evidence,page_id}'<>h::text) then raise exception 'Invalid page history';end if;
 if not exists(select from jsonb_array_elements(rows) r where r#>>'{evidence,action}'='website_figma_build_approval' and r#>>'{evidence,checksum}'=repeat('a',64) and r->>'author_id'=md5('owner')::uuid::text) then raise exception 'Approval lost';end if;
 if jsonb_array_length(public.website_figma_history(o,p))<>5 then raise exception 'Invalid project history';end if;
 select length(evidence#>>'{build,image}') into n from private.project_shared_chat_messages where id=md5('v1')::uuid;
 if n<>1800000 then raise exception 'Original source changed';end if;
 delete from private.project_shared_chat_messages where id=md5('receipt')::uuid;
 update private.project_shared_chat_messages set evidence='{}' where id=md5('approval')::uuid;
 if jsonb_array_length(public.website_figma_history(o,p))<>3 then raise exception 'Stale summary';end if;
 begin perform public.website_figma_history(o,p,md5('inaccessible')::uuid);raise exception 'Other page allowed';exception when insufficient_privilege then null;end;
 begin perform public.website_figma_history(o,md5('different')::uuid);raise exception 'Other project allowed';exception when insufficient_privilege then null;end;
 perform set_config('test.jwt','{"client_id":"api"}',true);
 begin perform public.website_figma_history(o,p);raise exception 'API token allowed';exception when insufficient_privilege then null;end;
 perform set_config('test.jwt','{}',true);perform set_config('test.user_id','',true);
 begin perform public.website_figma_history(o,p);raise exception 'Anonymous allowed';exception when insufficient_privilege then null;end;
 if has_function_privilege('anon','public.website_figma_history(uuid,uuid,uuid)','execute')
 or has_table_privilege('authenticated','private.website_figma_history','select') then raise exception 'Unexpected grant';end if;
end$$;

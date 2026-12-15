-- Run in an empty disposable PostgreSQL database.
\set ON_ERROR_STOP on
create schema auth;
create schema private;
create table private.fixture(id uuid,org uuid,project uuid,page uuid,card uuid,connection uuid,version uuid,chat_ok boolean,website_ok boolean,card_ok boolean);
insert into private.fixture select gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),true,true,true;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;
create table private.project_shared_chat_messages(id uuid primary key,organization_id uuid,project_id uuid,channel text,evidence jsonb);
create table private.website_page_work_links(project_id uuid,page_id uuid,kind text,work_id uuid);
create function private.project_shared_chat_access(o uuid,p uuid,channel text) returns void language plpgsql as $$begin
 if not exists(select from private.fixture where org=o and project=p and chat_ok and channel='website' and id=auth.uid()) then raise insufficient_privilege; end if;
end;$$;
create function private.website_read_authorized(o uuid,p uuid) returns void language plpgsql as $$begin
 if not exists(select from private.fixture where org=o and project=p and website_ok) then raise insufficient_privilege; end if;
end;$$;
create function private.work_asset_card(o uuid,p uuid,k text,pg uuid,w boolean) returns void language plpgsql as $$begin
 if not exists(select from private.fixture where org=o and project=p and page=pg and card_ok and k='page' and not w) then raise insufficient_privilege; end if;
end;$$;
create function private.website_inventory_rows(o uuid,p uuid) returns setof jsonb language sql as $$select jsonb_build_object('id',page,'revision',1,'url','https://fixture.invalid/about/') from private.fixture where org=o and project=p$$;
create function public.work_figma_settings(o uuid,p uuid) returns jsonb language sql as $$select jsonb_build_object('revision',1,'file',jsonb_build_object('file_key','fixture','id',connection)) from private.fixture where org=o and project=p$$;
create function public.read_website_figma_builds(uuid,uuid,uuid) returns jsonb language plpgsql as $$begin raise exception 'Bulk history touched'; end;$$;
insert into private.project_shared_chat_messages select version,org,project,'website',jsonb_build_object('action','website_figma_build','page_id',page,'page_revision',1,'page_url','https://fixture.invalid/about/','binding_revision',1,'connection_id',connection,'work_item_id',card,'build',jsonb_build_object('source',jsonb_build_object('file_key','fixture'))) from private.fixture;
insert into private.website_page_work_links select project,page,'engagement_work_item',card from private.fixture;
\ir ../migrations/20261215182500_read_exact_figma_draft_source.sql
begin;
do $$
declare f private.fixture; s private.project_shared_chat_messages; actual jsonb; field text;
begin
 select * into strict f from private.fixture;
 select * into strict s from private.project_shared_chat_messages where id=f.version;
 perform set_config('test.actor',f.id::text,true);
 insert into private.project_shared_chat_messages select gen_random_uuid(),f.org,f.project,'website',s.evidence||jsonb_build_object('history',repeat('x',512000)) from generate_series(1,12);
 actual:=private.website_figma_bound_source(f.org,f.project,f.page,f.version);
 if actual is distinct from to_jsonb(s) then raise exception 'Exact selected row required'; end if;
 foreach field in array array['anonymous','oauth','chat','website','card','wrong project','wrong page','wrong version','wrong action','wrong channel','page revision','URL','binding revision','file key','file connection','Work link'] loop
 begin
   case field
    when 'anonymous' then perform set_config('test.actor','',true);
    when 'oauth' then perform set_config('test.jwt','{"client_id":"externally-scoped"}',true);
    when 'chat' then update private.fixture set chat_ok=false;
    when 'website' then update private.fixture set website_ok=false;
    when 'card' then update private.fixture set card_ok=false;
    when 'wrong project' then update private.project_shared_chat_messages set project_id=gen_random_uuid() where id=f.version;
    when 'wrong page' then update private.project_shared_chat_messages set evidence=evidence||jsonb_build_object('page_id',gen_random_uuid()) where id=f.version;
    when 'wrong version' then delete from private.project_shared_chat_messages where id=f.version;
    when 'wrong action' then update private.project_shared_chat_messages set evidence=evidence||'{"action":"different"}' where id=f.version;
    when 'wrong channel' then update private.project_shared_chat_messages set channel='different' where id=f.version;
    when 'page revision' then update private.project_shared_chat_messages set evidence=evidence||'{"page_revision":2}' where id=f.version;
    when 'URL' then update private.project_shared_chat_messages set evidence=evidence||'{"page_url":"https://other.invalid/"}' where id=f.version;
    when 'binding revision' then update private.project_shared_chat_messages set evidence=evidence||'{"binding_revision":2}' where id=f.version;
    when 'file key' then update private.project_shared_chat_messages set evidence=jsonb_set(evidence,'{build,source,file_key}','"different"') where id=f.version;
    when 'file connection' then update private.project_shared_chat_messages set evidence=evidence||jsonb_build_object('connection_id',gen_random_uuid()) where id=f.version;
    when 'Work link' then delete from private.website_page_work_links where project_id=f.project;
   end case;
   perform private.website_figma_bound_source(f.org,f.project,f.page,f.version);
   raise exception 'Test failed: % accepted',field;
 exception when insufficient_privilege then null;
   when others then if sqlerrm<>'Page or Figma connection changed; import and review again' then raise; end if;
 end;
 end loop;
 raise notice 'Exact source returned without reading history; all 16 negative checks passed';
end;$$;
rollback;

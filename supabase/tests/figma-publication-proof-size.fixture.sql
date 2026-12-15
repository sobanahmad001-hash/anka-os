-- Empty, disposable PostgreSQL database only. Install the actual source, QA and approval
-- RPCs; stub their unrelated site/role lookups so no provider or real project is needed.
\set ON_ERROR_STOP on
create schema private;
create schema auth;
create schema extensions;
do $$begin
 if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role; end if;
end$$;
create table auth.users(id uuid primary key);
create table public.engagements(id uuid,project_id uuid,organization_id uuid,unique(id,project_id,organization_id));
create table private.project_shared_chat_messages(id uuid primary key);
create table private.website_publication_targets(id uuid primary key);
create function private.website_native_immutable() returns trigger language plpgsql as $$begin raise exception 'Immutable'; end$$;
create function public.get_website_publication_sources(uuid,uuid,uuid,uuid,jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
create function private.website_publication_registry_snapshot(jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
create function private.website_publication_project_registry(uuid,jsonb,uuid) returns void language sql as $$select$$;
set check_function_bodies=off;
\ir ../migrations/20261207194034_website_design_publication.sql
reset check_function_bodies;
\ir ../migrations/20261215195500_figma_publication_proof_size.sql
create function private.website_publication_actor(uuid,uuid,uuid,uuid) returns void language sql as $$select$$;
create function private.website_design_json(jsonb) returns text language sql as $$select $1::text$$;
create function extensions.digest(data text,algorithm text) returns bytea language sql as $$select sha256(convert_to(data,'UTF8')) where algorithm='sha256'$$;
create or replace function private.website_design_publication_current(o uuid,p uuid,e uuid,a uuid,sid uuid) returns jsonb language sql as $$
 select to_jsonb(s) from private.website_design_publication_sources s where (id,organization_id,project_id,engagement_id,created_by)=(sid,o,p,e,a)
$$;
create function pg_temp.proof(m jsonb) returns jsonb language sql as $$select jsonb_build_object('manifest',m,'source_sha256',encode(extensions.digest(private.website_design_json(m),'sha256'),'hex'),'renderer_sha256',repeat('d',64))$$;
begin;
do $$
declare o uuid:=gen_random_uuid();p uuid:=gen_random_uuid();e uuid:=gen_random_uuid();a uuid:=gen_random_uuid();pg uuid:=gen_random_uuid();v uuid:=gen_random_uuid();t uuid:=gen_random_uuid();
 sid uuid:=gen_random_uuid();qa uuid:=gen_random_uuid();approval uuid:=gen_random_uuid();m jsonb;candidate jsonb;proof jsonb;r jsonb;original jsonb;
 blocks text:=repeat('{"component":"sample"} '||chr(10),9602);
begin
 insert into auth.users values(a);insert into public.engagements values(e,p,o);insert into private.project_shared_chat_messages values(v);insert into private.website_publication_targets values(t);
 m:=jsonb_build_object('schema','anka-page-design-publication-v1','renderer','anka-figma-blocks-v1','scope',jsonb_build_object('organization_id',o,'project_id',p,'page_id',pg),'reply_id',v,'target_id',t,
  'page',jsonb_build_object('path','/','title','Fixture','post_content',blocks,'blocks_sha256',encode(extensions.digest(blocks,'sha256'),'hex')));
 if octet_length(blocks)<230000 then raise exception 'Fixture must exceed previous size limit'; end if;
 proof:=pg_temp.proof(m);
 original:=public.record_website_design_publication_source(o,p,e,a,sid,proof);
 if original->'proof' is distinct from proof or original is distinct from public.record_website_design_publication_source(o,p,e,a,sid,proof) then raise exception 'Stored or recovered proof changed'; end if;
 begin perform public.record_website_design_publication_source(o,p,e,a,sid,pg_temp.proof(jsonb_set(m,'{page,title}','"changed"')));
  raise exception 'Conflicting source retry accepted';exception when others then if sqlerrm<>'Original design source request differs' then raise;end if;end;
 perform public.accept_website_design_publication_qa(o,p,e,a,sid,qa,true,true,'Both fixture layouts checked');
 perform public.approve_website_design_publication(o,p,e,a,qa,approval,true);
 r:=public.get_website_publication_sources(o,p,e,a,jsonb_build_array(jsonb_build_object('source_kind','website_design','source_id',sid,'qa_receipt_id',qa,'approval_id',approval)));
 if r->'native_design' is distinct from proof or (select count(*) from private.website_design_publication_sources)<>1 then raise exception 'Downstream recovered proof changed';end if;
 -- 300,000 bytes with multibyte Unicode and an extra byte above it.
 perform public.record_website_design_publication_source(o,p,e,a,gen_random_uuid(),pg_temp.proof(jsonb_set(m,'{page,post_content}',to_jsonb(repeat('é',150000)))));
 -- Existing short stored native shape is still admitted, and the prior total bound remains strict.
 perform public.record_website_design_publication_source(o,p,e,a,gen_random_uuid(),pg_temp.proof(jsonb_set(jsonb_set(m,'{renderer}','"anka-native-desktop-mobile-v1"'),'{page,post_content}','"small"')));
 for candidate in select * from (values
  (jsonb_set(m,'{page,post_content}',to_jsonb(repeat('é',150000)||'x'))),
  (jsonb_set(m,'{renderer}','"anka-native-desktop-mobile-v1"')),
  (m-'renderer'),
  (m||jsonb_build_object('padding',repeat('z',32769))),
  (jsonb_set(m,'{page,post_content}',to_jsonb(repeat(chr(1),120000)))),
  (jsonb_set(m,'{page,post_content}',jsonb_build_array(blocks)))
 ) denied(value) loop
  begin perform public.record_website_design_publication_source(o,p,e,a,gen_random_uuid(),pg_temp.proof(candidate));
  raise exception 'Expected bounded proof rejection';exception when check_violation then null;end;
 end loop;
 raise notice 'Passed % block bytes, % serialized proof bytes, exact retry, QA/approval, maximum, and negative limits',octet_length(blocks),octet_length(proof::text);
end$$;
rollback;

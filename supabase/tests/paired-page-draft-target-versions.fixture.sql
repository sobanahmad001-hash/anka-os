-- Run with psql in an EMPTY disposable database. This test installs no customer data.
\set ON_ERROR_STOP on
create schema private;
create table private.website_publication_targets(id uuid primary key, organization_id uuid,project_id uuid,engagement_id uuid,connection_id uuid,connection_revision timestamptz,site_id uuid,base_url text,created_by uuid,version_number int);
create table private.hybrid_wordpress_draft_targets(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,user_id uuid,client_id uuid,card_kind text,card_id uuid,site_id uuid,base_url text,identity jsonb,verified_by uuid,verified_at timestamptz,revoked_at timestamptz);
create table private.website_paired_page_drafts(draft_target uuid primary key,publication_target uuid,page_id uuid,post_id bigint,owner_id uuid,card_id uuid,path text);
create table private.hybrid_wordpress_grants(user_id uuid,client_id uuid,organization_id uuid,project_id uuid,card_kind text,card_id uuid,draft_target_id uuid,expires_at timestamptz,revoked_at timestamptz,unique(user_id,client_id,project_id,card_kind,card_id));
create table private.fixture(org uuid,project uuid,page uuid,actor uuid,version uuid,card uuid,site uuid,connection uuid,engagement uuid,v1 uuid,v2 uuid,path text);
insert into private.fixture select gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'/about/';
create function public.website_paired_draft_offer(o uuid,p uuid,pg uuid,v uuid) returns jsonb language plpgsql as $$
declare f private.fixture; sites jsonb;
begin
 select * into strict f from private.fixture where (org,project,page,version,actor)=(o,p,pg,v,(current_setting('request.jwt.claims')::jsonb->>'sub')::uuid);
 select jsonb_build_array(jsonb_build_object('id',id)) into sites from private.website_publication_targets where organization_id=o and project_id=p order by version_number desc limit 1;
 return jsonb_build_object('sites',sites,'path',f.path,'page_id',pg,'scope',jsonb_build_object('organization_id',o,'project_id',p,'card_kind','engagement_work_item','card_id',f.card));
end;$$;
create function public.get_website_publication_target(o uuid,p uuid,e uuid,a uuid,target uuid,c uuid) returns jsonb language plpgsql as $$
begin
 if target is distinct from (select id from private.website_publication_targets where organization_id=o and project_id=p and engagement_id=e and created_by=a order by version_number desc limit 1) then raise exception 'Current verified target required'; end if;
 return '{"connection":{"project_publication":true,"username":"fixture"}}';
end;$$;
create function public.read_project_wordpress_publication_password(uuid,uuid,uuid,uuid,uuid) returns text language sql as $$select 'fixture-only'::text$$;
\ir ../migrations/20261215181000_paired_page_draft_target_versions.sql
begin;
do $$
declare f private.fixture; a jsonb; b jsonb; receipt jsonb; initial uuid; wrong uuid:=gen_random_uuid(); oldsite uuid; rotated uuid; field text;
begin
 select * into strict f from private.fixture;
 insert into private.website_publication_targets values(f.v1,f.org,f.project,f.engagement,f.connection,now(),f.site,'https://fixture.invalid',f.actor,1);
 a:=public.resolve_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,f.v1);
 if a->>'draft_id' is not null then raise exception 'Initial pairing must start without an old post'; end if;
 receipt:=jsonb_build_object('identity',jsonb_build_object('protocol','anka-drafts-v1','scope',a#>'{authority,scope}','origin',a->>'origin','site_id',f.site,'draft_only',true,'can_publish',false,'can_edit_pages',false),'status','draft','page_id',f.page,'path',f.path,'post_id',45);
 initial:=(public.record_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,f.v1,receipt)->>'draft_id')::uuid;
 insert into private.website_publication_targets select f.v2,organization_id,project_id,engagement_id,connection_id,connection_revision,site_id,base_url,created_by,2 from private.website_publication_targets where id=f.v1;
 foreach rotated in array array[f.v1,f.v2] loop
   b:=public.resolve_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,rotated);
   if b->>'current_target_id'<>f.v2::text or b->>'draft_id'<>initial::text or b#>>'{authority,post_id}'<>'45' then raise exception 'Revision lost original post'; end if;
   a:=public.record_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,rotated,receipt);
   if a->>'draft_id'<>initial::text or a->>'post_id'<>'45' then raise exception 'Confirmation created a different post'; end if;
 end loop;
 if (select count(*) from private.website_paired_page_drafts)<>1 or (select count(*) from private.hybrid_wordpress_grants)<>1 then raise exception 'Duplicate grant'; end if;
 begin
   perform public.record_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,f.v2,receipt||'{"post_id":46}');
   raise exception 'Test failed: different post accepted';
 exception when others then if sqlerrm not like 'Original private post changed%' then raise; end if; end;
 foreach field in array array['actor','page','project','org','version','card','path','revoked','origin','site','credential revision','connection','department scope','provisioner','intermediate rotation'] loop
   begin
     case field
       when 'actor' then update private.fixture set actor=wrong;
       when 'page' then update private.fixture set page=wrong;
       when 'project' then update private.fixture set project=wrong;
       when 'org' then update private.fixture set org=wrong;
       when 'version' then update private.fixture set version=wrong;
       when 'card' then update private.fixture set card=wrong;
       when 'path' then update private.fixture set path='/different/';
       when 'revoked' then update private.hybrid_wordpress_grants set revoked_at=now();
       when 'origin' then update private.website_publication_targets set base_url='https://different.invalid' where id=f.v2;
       when 'site' then update private.website_publication_targets set site_id=wrong where id=f.v2;
       when 'credential revision' then update private.website_publication_targets set connection_revision=now()+interval '1 second' where id=f.v2;
       when 'connection' then update private.website_publication_targets set connection_id=wrong where id=f.v2;
       when 'department scope' then update private.website_publication_targets set engagement_id=wrong where id=f.v2;
       when 'provisioner' then update private.website_publication_targets set created_by=wrong where id=f.v2;
       when 'intermediate rotation' then
         update private.website_publication_targets set version_number=3 where id=f.v2;
         insert into private.website_publication_targets select gen_random_uuid(),organization_id,project_id,engagement_id,connection_id,connection_revision,wrong,base_url,created_by,2 from private.website_publication_targets where id=f.v2;
     end case;
     perform public.resolve_paired_page_draft(f.org,f.project,f.page,f.version,f.actor,f.v1);
     raise exception 'Test failed: % accepted',field;
   exception when insufficient_privilege or no_data_found then null; end;
 end loop;
 raise notice 'Original and new target reopen the same private post; 15 negative scope and identity cases passed.';
end;$$;
rollback;

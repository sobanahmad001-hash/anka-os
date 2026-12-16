-- Synthetic data, including the fixed IDs used by the HomeSentra sequencing rule.
insert into public.organizations(id,status,slug) values(md5('wp-dependency-org')::uuid,'active','fixture-domain');
insert into public.projects(id,organization_id,name,status,owner_id) values
 ('90d76f02-69a6-47e2-b77e-7bac5adf6f2c',md5('wp-dependency-org')::uuid,'Fixture site','active',md5('mm_owner')::uuid);
create or replace function private.website_inventory_rows(uuid,uuid) returns setof jsonb language sql as $$
 select jsonb_build_object('id',id,'url','https://homesentra.com'||path,'path',path,'sourceId',case when id=md5('signed-seo-about-inventory')::uuid::text then '025e9b5e-6338-4053-a24c-1fd1e0cce00b' end)
 from (values ('f32b29d5-702d-48c2-8d9e-13c047fd2f2b','/'),('025e9b5e-6338-4053-a24c-1fd1e0cce00b','/about/'),(md5('signed-seo-about-inventory')::uuid::text,'/about/')) v(id,path)
$$;
-- Install synthetic historical outcomes without initiating a publication. The
-- actual command guard is tested separately by the owner and delegated suites.
alter table private.website_publication_commands disable trigger sphere_command;
do $test$
declare p uuid:='90d76f02-69a6-47e2-b77e-7bac5adf6f2c'; home uuid:='f32b29d5-702d-48c2-8d9e-13c047fd2f2b';
 about uuid:='025e9b5e-6338-4053-a24c-1fd1e0cce00b'; o uuid:=md5('wp-dependency-org')::uuid;
 a uuid:=md5('mm_owner')::uuid; e uuid:=gen_random_uuid(); conn uuid:=gen_random_uuid(); site uuid:=gen_random_uuid();
 cur uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); orig uuid:=gen_random_uuid();
 draft uuid:=gen_random_uuid(); card uuid:=gen_random_uuid(); client uuid:=gen_random_uuid(); url text:='https://homesentra.com';
 rev uuid:=gen_random_uuid(); cmd uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 undo uuid:=gen_random_uuid(); undo_cmd uuid:=gen_random_uuid(); undo_req uuid:=gen_random_uuid();
 inventory jsonb; s jsonb; page jsonb:=jsonb_build_object('managed_page_id',about,'post_id',77,'sha256',repeat('b',64),'post_type','page','post_status','publish','path','/about');
begin
 insert into public.integration_connections(id,organization_id,status,provider,updated_at) values(conn,o,'verified','wordpress',now());
 insert into private.website_publication_targets(id,organization_id,project_id,engagement_id,connection_id,connection_revision,base_url,version_number,site_id,created_by)
 select id,o,p,e,conn,now(),url,n,site,a from (values(orig,1),(mid,2),(cur,3)) v(id,n);
 insert into private.website_paired_page_drafts values(draft,orig,about,36,'/about/',a,card);
 insert into private.hybrid_wordpress_draft_targets values(draft,o,p,a,client,'engagement_work_item',card,site,url,null);
 insert into private.hybrid_wordpress_grants values(draft,o,p,a,client,'engagement_work_item',card,now()+interval '4 days',null);
 if private.sphere_release_context(p,'page',about)#>>'{paired,post}' is distinct from '36'
    or private.sphere_website_state(p,home) is distinct from 'hold' then raise exception 'Saved draft or prerequisite missing';end if;
 update private.website_publication_targets set site_id=gen_random_uuid() where id=mid;
 if private.sphere_saved_wordpress_draft(cur,array[about],'/about/') is not null then raise exception 'Interrupted site identity';end if;
 update private.website_publication_targets set site_id=site where id=mid;
 update private.hybrid_wordpress_grants set revoked_at=now();
 if private.sphere_saved_wordpress_draft(cur,array[about],'/about/') is not null then raise exception 'Revoked draft';end if;
 update private.hybrid_wordpress_grants set revoked_at=null;
 insert into private.website_paired_page_drafts values(gen_random_uuid(),cur,about,39,'/about/',a,card);
 if private.sphere_saved_wordpress_draft(cur,array[about],'/about/') is not null then raise exception 'Ambiguous draft';end if;
 delete from private.website_paired_page_drafts where post_id=39;
 if private.sphere_saved_wordpress_draft(cur,array[home],'/about/') is not null or
    private.sphere_saved_wordpress_draft(cur,array[about],'/else/') is not null then raise exception 'Page/path mismatch';end if;
 insert into private.website_publication_reviews(id,target_id,kind,snapshot,created_by)
 values(rev,cur,'publication',jsonb_build_object('pages',jsonb_build_array(jsonb_build_object('page_id',about,'path','/about','qa',jsonb_build_object('receipt_id',card),'release_approval',jsonb_build_object('id',client)))),a);
 insert into private.website_publication_commands(id,review_id,request_id) values(cmd,rev,req);
 inventory:=jsonb_build_object('inventory',jsonb_build_object('site_id',site,'head',req,'origin',url,'complete',true,'posts',jsonb_build_array(page)));
 insert into private.website_publication_results values(cmd,'succeeded',jsonb_build_object('command_id',cmd,'backup_snapshot_sha256',repeat('a',64)),inventory);
 if private.sphere_website_state(p,home)='hold' then raise exception 'Verified About did not clear dependency';end if;
 -- The public post is independent from the reviewed private draft.
 s:=jsonb_build_object('target',cur,'state','verification','approved',true,'client',false,'hold',false,'seo_matches',true,'copy',card,'seo',client,
   'url',url||'/about/','command',jsonb_build_object('id',cmd),'source',jsonb_build_object('id',rev,'qa',card,'approval',client),
   'evidence',jsonb_build_object('authorize',jsonb_build_object('id',req),'qa',jsonb_build_object(
     'method','signed_wordpress_draft','source',rev,'qa',card,'approval',client,'copy',card,'seo',client)));
 if private.sphere_signed_seo_post(p,about,cur,a,s)->>'post_id' is distinct from '77' then raise exception 'Missing published post for signed SEO';end if;
 if private.sphere_signed_seo_post(p,md5('signed-seo-about-inventory')::uuid,cur,a,s)->>'managed_page_id' is distinct from about::text then raise exception 'Canonical inventory alias could not verify original managed ID';end if;
 if private.sphere_signed_seo_post(p,about,cur,gen_random_uuid(),s) is not null or
    private.sphere_signed_seo_post(p,home,cur,a,s) is not null or private.sphere_signed_seo_post(p,about,orig,a,s) is not null or
    private.sphere_signed_seo_post(p,about,cur,a,s||'{"state":"release"}'::jsonb) is not null or
    private.sphere_signed_seo_post(p,about,cur,a,s||'{"client":true}'::jsonb) is not null or
    private.sphere_signed_seo_post(p,about,cur,a,s-'copy') is not null or
    private.sphere_signed_seo_post(p,about,cur,a,jsonb_set(s,'{evidence,qa,qa}',to_jsonb(home))) is not null then raise exception 'Signed SEO eligibility mismatch';end if;
 insert into private.sphere_site_freezes(project_id,site,reason,placed_by) values(p,url,'Separate active site freeze',a);
 if private.sphere_website_state(p,home) is distinct from 'hold' then raise exception 'Site hold lost';end if;
 update private.sphere_site_freezes set lifted_at=now(),lifted_by=a where project_id=p;
 update private.website_publication_results set remote_state=jsonb_set(inventory,'{inventory,posts,0,managed_page_id}',to_jsonb(home)) where command_id=cmd;
 if private.sphere_website_state(p,home) is distinct from 'hold' then raise exception 'Incorrect About identity';end if;
 update private.website_publication_results set remote_state=inventory where command_id=cmd;
 insert into private.website_publication_reviews(id,target_id,kind,snapshot,created_by) values(undo,cur,'rollback','{}',a);
 insert into private.website_publication_commands(id,review_id,request_id,created_at) values(undo_cmd,undo,undo_req,clock_timestamp()+interval '1 second');
 if private.sphere_website_state(p,home) is distinct from 'hold' then raise exception 'Unreconciled rollback';end if;
 insert into private.website_publication_results(command_id,outcome,remote_state) values(undo_cmd,'succeeded',
    jsonb_set(jsonb_set(inventory,'{inventory,posts}','[]'),'{inventory,head}',to_jsonb(undo_req)));
 if private.sphere_website_state(p,home) is distinct from 'hold' then raise exception 'Rollback left dependency satisfied';end if;
end;$test$;
alter table private.website_publication_commands enable trigger sphere_command;

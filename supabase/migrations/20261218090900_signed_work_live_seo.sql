begin;

-- Identify the public post produced by the exact approved design, which may
-- differ from the unpublished source post used for its original review.
create function private.sphere_signed_seo_post(p uuid,c uuid,t uuid,a uuid,s jsonb)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('post_id',post->'post_id','managed_page_id',post->'managed_page_id','sha256',post->'sha256')
 from public.projects project
 join private.website_publication_targets target on target.id=t and target.project_id=project.id
 join private.website_publication_reviews review on review.target_id=target.id and review.kind='publication'
 join private.website_publication_commands cmd on cmd.review_id=review.id and cmd.id::text=s#>>'{command,id}'
 join private.website_publication_results res on res.command_id=cmd.id and res.outcome='succeeded'
 cross join lateral private.website_inventory_rows(project.organization_id,project.id) page
 cross join lateral jsonb_array_elements(review.snapshot->'pages') item
 cross join lateral jsonb_array_elements(res.remote_state#>'{inventory,posts}') post
 where project.id=p and project.archived_at is null
 and (project.owner_id=a or exists(select from public.organization_memberships m
      where m.organization_id=project.organization_id and m.user_id=a and m.member_kind='team'
      and m.role='system_owner' and m.status='active'))
 and s->>'target'=t::text and s->>'state' in ('verification','verified')
 and s @> '{"approved":true,"client":false,"hold":false,"seo_matches":true}'::jsonb
 and s#>>'{evidence,authorize,id}' is not null and s#>>'{evidence,qa,method}'='signed_wordpress_draft'
 and (s#>>'{evidence,qa,source}',s#>>'{evidence,qa,qa}',s#>>'{evidence,qa,approval}',s#>>'{evidence,qa,copy}',s#>>'{evidence,qa,seo}')
   =(s#>>'{source,id}',s#>>'{source,qa}',s#>>'{source,approval}',s->>'copy',s->>'seo')
 and page->>'id'=c::text and page->>'url'=s->>'url' and item->>'page_id' in (c::text,page->>'sourceId')
 and item->>'path'=coalesce(nullif(rtrim(page->>'path','/'),''),'/')
 and item#>>'{qa,receipt_id}'=s#>>'{source,qa}' and item#>>'{release_approval,id}'=s#>>'{source,approval}'
 and post->>'managed_page_id'=item->>'page_id' and post->>'path'=item->>'path'
 and post @> '{"post_type":"page","post_status":"publish"}' and post->>'sha256'~'^[a-f0-9]{64}$'
 and post->>'post_id'~'^[1-9][0-9]{0,14}$'
 and res.receipt->>'command_id'=cmd.id::text and res.receipt->>'backup_snapshot_sha256'~'^[a-f0-9]{64}$'
 and res.remote_state#>>'{inventory,head}'=cmd.request_id::text and res.remote_state#>>'{inventory,origin}'=target.base_url
 and res.remote_state#>>'{inventory,site_id}'=target.site_id::text and res.remote_state#>'{inventory,complete}'='true'::jsonb
 and private.sphere_verified_wordpress_page(t,(item->>'page_id')::uuid,item->>'path')
$$;
revoke all on function private.sphere_signed_seo_post(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,anka_design_only,service_role;

do $migration$
declare fn text; anchor text;
begin
 fn:=pg_get_functiondef('private.sphere_web_details(uuid,uuid,jsonb)'::regprocedure);
 anchor:='''project_id'',p,''page_id'',c';
 if strpos(fn,anchor)=0 then raise exception 'Missing page evidence fields';end if;
 execute replace(fn,anchor,anchor||',''signed_seo_post'',private.sphere_signed_seo_post(p,c,t.id,auth.uid(),s)');
 fn:=pg_get_functiondef('public.sphere_website_manager_command(uuid,uuid,uuid,uuid,text,text,jsonb)'::regprocedure);
 anchor:='s#>>''{evidence,qa,preview,digest}'' is null';
 if strpos(fn,anchor)=0 then raise exception 'Missing staging QA gate';end if;
 fn:=replace(fn,anchor,'('||anchor||' and (p_operation not in (''get_website_publication_target'',''read_project_wordpress_publication_password'',''observation'') or private.sphere_signed_seo_post(p,p_page,p_target,a,s) is null))');
 anchor:='s#>>''{paired,post}'' is distinct from p_args->>''post''';
 if strpos(fn,anchor)=0 then raise exception 'Missing observation post binding';end if;
 execute replace(fn,anchor,'(case when s#>>''{evidence,qa,method}''=''signed_wordpress_draft'' then private.sphere_signed_seo_post(p,p_page,p_target,a,s)->>''post_id'' else s#>>''{paired,post}'' end) is distinct from p_args->>''post''');
end;$migration$;
notify pgrst,'reload schema';
commit;

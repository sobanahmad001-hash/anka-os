begin;
set local lock_timeout='5s';

-- Transient rendering, never an approval. The visitor can only reopen their own
-- job, for the current Work package, while their project access is still active.
create table private.sphere_render_checks(
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects on delete cascade,
 page_id uuid not null, source_id uuid not null, actor uuid not null, package text not null,
 created_at timestamptz not null default now(), state text not null default 'waiting',
 html text, report jsonb, checked_at timestamptz,
 constraint bounded_preview check(octet_length(html)<=320000)
);
alter table private.sphere_render_checks enable row level security;
revoke all on private.sphere_render_checks from public,anon,authenticated,anka_design_only,service_role;
create index sphere_render_current on private.sphere_render_checks(project_id,page_id,source_id,created_at desc);
select cron.schedule('anka-clear-render-checks','*/5 * * * *',$job$
 update private.sphere_render_checks set html=null where html is not null and created_at<now()-interval '10 minutes';
 delete from private.sphere_render_checks where created_at<now()-interval '24 hours';
$job$);

create function private.sphere_delivery_step(p uuid,c uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare
 s jsonb:=private.sphere_page_context(p,c);
 v private.website_figma_history; src record; last_check jsonb; current_build boolean;
begin
 if s is null then return jsonb_build_object('stage','prerequisite');end if;
 select * into v from private.website_figma_history where project_id=p and page_id=c::text
   and evidence->>'action'='website_figma_build' order by created_at desc,id desc limit 1;
 select t.id,t.reply_id,t.proof#>>'{manifest,source_draft,version}' as version,
   t.proof#>>'{manifest,source_draft,post_id}' as post,t.proof#>>'{manifest,origin}' as origin
 into src from private.website_design_publication_sources t
 where t.project_id=p and t.page_id=c and t.id=(s#>>'{source,id}')::uuid and t.target_id=(s->>'target')::uuid
   and t.proof#>>'{manifest,renderer}'='anka-figma-blocks-v1';
 current_build:=coalesce(src.id is not null and v.id=src.reply_id and src.post=s#>>'{paired,post}',false);
 if current_build then
  select jsonb_build_object('time',checked_at,'widths',report) into last_check
   from private.sphere_render_checks where project_id=p and page_id=c and source_id=src.id
    and package=s->>'package' and created_at>now()-interval '24 hours'
    order by created_at desc limit 1;
 end if;
 return jsonb_build_object('stage',s->'state','hold',s->'hold','client',s->'client','approved',s->'approved',
  'seoMatches',s->'seo_matches','qa',s#>>'{source,qa}' is not null,'accepted',s#>>'{source,approval}' is not null,
  'authorized',s#>>'{evidence,authorize,id}' is not null,'package',s->'package','site',s->'site',
  'build',v.id,'built',v.created_at,'source',src.id,'current',current_build,
  'draft',case when current_build then jsonb_build_object('version',src.version,'post',src.post::bigint,'origin',src.origin) end,
  'check',last_check);
end;$$;
revoke all on function private.sphere_delivery_step(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

create function private.sphere_render_action(p uuid,op text,args jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a uuid:=auth.uid(); c uuid:=(args->>'page')::uuid; s jsonb; j private.sphere_render_checks;
 config private.website_tracking_scheduler;secret text; r jsonb:=args->'report';
begin
 if a is null or not exists(select from public.projects where id=p and private.delivery_manager(organization_id,p,a))
 then raise insufficient_privilege; end if;
 s:=private.sphere_delivery_step(p,c);
 if s->>'current' is distinct from 'true' or s->>'source' is distinct from args->>'source' or
   s->>'package' is distinct from args->>'package' then raise exception 'Refresh the page and prepare its current WordPress draft first.';end if;
 if op='inspect' then
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('/',p,c,a),172));
  select * into j from private.sphere_render_checks where project_id=p and page_id=c and actor=a and source_id=(s->>'source')::uuid
    and package=s->>'package' and created_at>now()-interval '8 seconds' order by created_at desc limit 1;
  if found then return jsonb_build_object('job',j.id);end if;
  select * into strict config from private.website_tracking_scheduler where enabled
    and endpoint ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/website-tracking$';
  select decrypted_secret into strict secret from vault.decrypted_secrets where id=config.secret_id;
  insert into private.sphere_render_checks(project_id,page_id,actor,source_id,package)
    values(p,c,a,(s->>'source')::uuid,s->>'package') returning * into j;
  perform net.http_post(url:=replace(config.endpoint,'/website-tracking','/sphere-draft-review'),
    headers:=jsonb_build_object('Content-Type','application/json','x-anka-website-worker',secret),
    body:=jsonb_build_object('job',j.id),timeout_milliseconds:=50000);
  return jsonb_build_object('job',j.id);
 end if;
 select * into strict j from private.sphere_render_checks where id=(args->>'job')::uuid and actor=a and project_id=p
   and page_id=c and package=s->>'package' and source_id=(s->>'source')::uuid and created_at>now()-interval '10 minutes';
 if op='inspect_result' then
  return jsonb_build_object('state',j.state,'html',j.html,'draft',s->'draft','source',j.source_id);
 elsif op='inspect_report' and j.state='ready' and j.html is not null then
  if octet_length(r::text)>2000 or jsonb_array_length(r) is distinct from 6 or
    (select array_agg((x->>'width')::int order by n) from jsonb_array_elements(r) with ordinality z(x,n))
    is distinct from array[1920,1440,1024,768,390,360] or exists(
     select from jsonb_array_elements(r) x where x-array['width','issues','images','warnings']<>'{}'
      or not x?&array['width','issues','images','warnings'] or exists(
       select from jsonb_each(x) f where jsonb_typeof(f.value)<>'number' or f.value::text!~'^[0-9]{1,5}$'))
    then raise invalid_parameter_value;end if;
  update private.sphere_render_checks set report=r,checked_at=now(),html=null,state='complete' where id=j.id and state='ready';
  if not found then raise serialization_failure;end if;
  return jsonb_build_object('recorded',true);
 end if;
 raise invalid_parameter_value;
end;$$;
revoke all on function private.sphere_render_action(uuid,text,jsonb) from public,anon,authenticated,anka_design_only,service_role;

-- The worker takes a job identifier only. Destination, operation, version,
-- eligible manager and private draft scope are never provided by a client.
create function public.sphere_render_worker(job uuid, rendered text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.sphere_render_checks; s jsonb; t jsonb; m jsonb; o uuid; u uuid; v uuid; dest uuid;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 select * into strict j from private.sphere_render_checks where id=job and created_at>now()-interval '90 seconds' for update;
 if rendered='' and j.state in ('waiting','reading') then
  update private.sphere_render_checks set state='failed',html=null where id=job;return '{"saved":true}';
 end if;
 select organization_id,owner_id into strict o,u from public.projects where id=j.project_id and archived_at is null;
 if private.delivery_manager(o,j.project_id,j.actor) is not true then raise insufficient_privilege;end if;
 s:=private.sphere_delivery_step(j.project_id,j.page_id);
 if s->>'current' is distinct from 'true' or s->>'source' is distinct from j.source_id::text or
    s->>'package' is distinct from j.package then raise serialization_failure;end if;
 select proof->'manifest',reply_id,target_id into strict m,v,dest from private.website_design_publication_sources
  where id=j.source_id and project_id=j.project_id and page_id=j.page_id and organization_id=o;
 t:=public.resolve_paired_page_draft(o,j.project_id,j.page_id,v,u,dest);
 if (t#>>'{authority,post_id}',t#>>'{authority,site_id}',t->>'origin',t#>>'{authority,scope,card_id}',t->>'current_target_id')
   is distinct from (m#>>'{source_draft,post_id}',m->>'site_id',m->>'origin',m#>>'{scope,work_item_id}',dest::text)
   or not exists(select from private.hybrid_wordpress_grants g join private.hybrid_wordpress_draft_targets h on h.id=g.draft_target_id
    where h.id=(t->>'draft_id')::uuid and g.user_id=u and g.project_id=j.project_id and g.card_id=(m#>>'{scope,work_item_id}')::uuid
     and g.expires_at>now() and g.revoked_at is null and h.revoked_at is null)
   then raise insufficient_privilege;end if;
 if rendered is null and j.state='waiting' then
  update private.sphere_render_checks set state='reading' where id=job;
  return t||jsonb_build_object('version',m#>>'{source_draft,version}','digest',m#>>'{page,blocks_sha256}');
 elsif j.state='reading' and rendered like '<!doctype html>%' then
  update private.sphere_render_checks set state='ready',html=rendered where id=job;return '{"saved":true}';
 end if;
 raise invalid_parameter_value;
end;$$;
revoke all on function public.sphere_render_worker(uuid,text) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.sphere_render_worker(uuid,text) to service_role;

do $patch$
declare f text:=pg_get_functiondef('public.sphere_delivery(uuid,text,jsonb)'::regprocedure);
begin
 f:=replace(f,$a$if p_action <> 'read' then$a$,$b$if p_action in ('inspect','inspect_result','inspect_report') then
    return private.sphere_render_action(p_project,p_action,p_input);
   end if;
   if p_action <> 'read' then$b$);
 f:=replace(f,$a$'release',(select jsonb_build_object$a$,$b$'delivery',private.sphere_delivery_step(p_project,(i->>'id')::uuid),
 'release',(select jsonb_build_object$b$);
 if strpos(f,'private.sphere_render_action')=0 or strpos(f,'private.sphere_delivery_step')=0 then raise exception 'Check delivery projection';end if;
 execute f;
end;$patch$;

-- Reuse the existing immutable layout records, approvals and binding checks.
-- Ordinary manager access is unchanged. Organization owners can use them too.
do $patch$
declare f text:=pg_get_functiondef('public.sphere_site_library(uuid,text,jsonb)'::regprocedure);
begin
 f:=replace(f,$a$if auth.role() is distinct from 'anka_design_only' or$a$,$b$if coalesce(auth.role(),'') not in ('authenticated','anka_design_only') or$b$);
 f:=replace(f,$a$if org is null or not private.bound_marketing_manager(org,p_project,actor_id) then$a$,
  $b$if org is null or private.delivery_manager(org,p_project,actor_id) is not true then$b$);
 f:=replace(f,$a$if prefs-array['width','align','style']<>'{}'$a$,
  $b$if prefs-array['width','align','style','sections']<>'{}'
      or (prefs?'sections' and prefs->>'sections' !~ '^(plain|inset|accent)(,(plain|inset|accent)){0,11}$')$b$);
 if strpos(f,'private.delivery_manager')=0 or strpos(f,'plain|inset')=0 then raise exception 'Check site library baseline';end if;
 execute f;
end;$patch$;
grant execute on function public.sphere_site_library(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

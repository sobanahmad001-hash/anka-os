-- A checkpoint belongs to the existing Project Work page and exact Figma message.
-- This is advisory execution evidence only. It cannot approve QA or publication.
create table private.sphere_private_builds (
 project_id uuid not null references public.projects(id) on delete cascade,
 page_id uuid not null, version_id uuid primary key, approval_id uuid not null,
 request_id uuid not null unique default gen_random_uuid(), owner_id uuid not null,
 inputs jsonb not null, brief jsonb not null, stage text not null,
 lease uuid, expires timestamptz, attempts integer not null default 0,
 expected_version text, saved_version text, revision_id bigint, blocks_sha256 text, receipt_id uuid,
 report jsonb, started timestamptz not null default now(), updated timestamptz not null default now()
);
alter table private.sphere_private_builds enable row level security;
revoke all on private.sphere_private_builds from public, anon, authenticated;
create index sphere_build_page on private.sphere_private_builds(project_id,page_id,updated desc);

create function public.sphere_private_build(p_project uuid,p_action text,p_page uuid default null,
 p_version uuid default null,p_approval uuid default null,p_lease uuid default null,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 o uuid; a uuid:=auth.uid(); ctx jsonb; binding jsonb; src jsonb; snapshot jsonb; existing jsonb;
 j private.sphere_private_builds; owner_key uuid; latest uuid; problem text; payload jsonb;
begin
 if auth.role() is distinct from 'authenticated' or a is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 select organization_id,owner_id into strict o,owner_key from public.projects where id=p_project and archived_at is null;
 if p_action='list' then
   if private.delivery_manager(o,p_project,a) is not true then raise insufficient_privilege;end if;
   return coalesce((select jsonb_agg(jsonb_build_object('page',b.page_id,'version',b.version_id,
      'updated',b.updated,'revision',b.revision_id,'attempts',b.attempts,'stage',b.stage,
      'report',b.report,'motion',b.brief->'motion','started',b.started,
      'current',b.version_id=(select h.id from private.website_figma_history h where h.project_id=p_project
      and h.page_id=b.page_id::text and h.evidence->>'action'='website_figma_build' order by h.created_at desc,h.id desc limit 1)))
     from (select distinct on (page_id) * from private.sphere_private_builds where project_id=p_project
      order by page_id,updated desc) b),'[]'::jsonb);
 end if;
 if owner_key is distinct from a or p_page is null or p_version is null then raise insufficient_privilege;end if;
 if p_project <> '90d76f02-69a6-47e2-b77e-7bac5adf6f2c' then raise exception 'Complete the HomeSentra pilot before enabling other sites.';end if;
 if p_input is null or jsonb_typeof(p_input)<>'object' or octet_length(p_input::text)>16000 then raise exception 'Invalid checkpoint'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_page::text,9341));
 select * into j from private.sphere_private_builds where version_id=p_version for update;
 if found and (j.project_id,j.page_id,j.owner_id) is distinct from (p_project,p_page,a) then raise insufficient_privilege;end if;
 if p_action='pause' and p_lease is not null and j.lease=p_lease then
   update private.sphere_private_builds set stage=case when attempts>=3 then 'engineering' else 'paused' end,
      lease=null,expires=null,updated=now() where version_id=p_version;
   return '{}'::jsonb;
 end if;
 select h.id into latest from private.website_figma_history h where h.project_id=p_project and h.page_id=p_page::text
   and h.evidence->>'action'='website_figma_build' order by h.created_at desc,h.id desc limit 1;
 if latest is distinct from p_version then raise exception 'A newer Figma build supersedes this selection.';end if;
 problem:=private.sphere_blocker(p_project,'page',p_page)->>'title';
 if problem is not null then raise exception 'Resolve the shared prerequisite first — %',problem; end if;
 ctx:=private.sphere_page_context(p_project,p_page);
 if ctx is null or ctx->>'approved' is distinct from 'true' or ctx->>'client' is distinct from 'false'
   or ctx->>'hold' is distinct from 'false' or ctx->>'design' is null or ctx->>'copy' is null then
   raise exception 'Review the current Project Work copy, design and delivery holds.';end if;
 if ctx->>'seo_matches' is distinct from 'true' or nullif(btrim(ctx#>>'{seo_fields,canonical}'),'') is null then
   raise exception 'Review this page’s current SEO title, description and canonical URL.';end if;
 if p_action='inspect' then
    src:=private.website_figma_source(o,p_project,p_page,p_version);
    binding:=public.website_figma_draft_target(o,p_project,p_page,p_version);
 else
    payload:=public.website_figma_execution_source(o,p_project,p_page,p_version,p_approval);
    src:=payload->'source';binding:=payload->'grant';
 end if;
 if binding->>'base_url' is distinct from 'https://homesentra.com' or binding->>'base_url' is distinct from ctx->>'destination'
   or binding->>'target_id' is distinct from ctx#>>'{paired,draft}' or binding->>'draft_only' is distinct from 'true'
   or binding->>'site_id' is null or ctx#>>'{paired,post}' is null then raise exception 'Review the bound site and private draft.';end if;
 if p_action<>'inspect' and binding->>'post_id' is distinct from ctx#>>'{paired,post}' then
   raise exception 'The approved WordPress post no longer matches.';end if;
 if src#>>'{evidence,build,executable}' is distinct from 'true'
   or src#>>'{evidence,build,source,content,version_id}' is distinct from ctx->>'copy'
   or src#>>'{evidence,build,source,content,design_version_id}' is distinct from ctx->>'design'
   then raise exception 'Rebuild with the approved copy and frame pair.';end if;
 snapshot:=jsonb_build_object('origin',binding->'base_url','site_id',binding->'site_id',
   'post_id',(ctx#>>'{paired,post}')::bigint,'target',binding->'target_id',
   'copy',ctx->'copy','design',ctx->'design','seo',ctx->'seo','fields',ctx->'seo_fields',
   'keywords',ctx->'keywords','url',ctx->'url','approval',ctx->'approval','checksum',src#>'{evidence,checksum}',
   'desktop',src#>'{evidence,build,source,desktop_id}','mobile',src#>'{evidence,build,source,mobile_id}');
 if j.version_id is not null and j.inputs is distinct from snapshot then raise exception 'Inputs changed. Review a new saved build.';end if;
 if p_action='inspect' then return snapshot||jsonb_build_object('stage',j.stage,'brief',j.brief,'report',j.report,'attempts',j.attempts,'revision_id',j.revision_id);end if;
 if p_lease is null or p_approval is null then raise insufficient_privilege;end if;
 if p_action='claim' then
   if p_input->'inputs' is distinct from snapshot then raise exception 'Reviewed inputs have changed.';end if;
   existing:=p_input->'brief';
   if jsonb_typeof(existing) is distinct from 'object' or existing->>'confirmed' is distinct from 'true'
     or coalesce(existing->>'motion','') not in ('static','custom')
     or exists(select from unnest(array['backup','rights','links','intent','reference']) k
       where jsonb_typeof(existing->k) is distinct from 'string' or length(btrim(existing->>k)) not between 1 and 800)
     then raise exception 'Review recovery, rights, links, search intent and motion.';end if;
   if j.version_id is null then
     insert into private.sphere_private_builds(project_id,page_id,version_id,approval_id,owner_id,inputs,brief,stage)
       values(p_project,p_page,p_version,p_approval,a,snapshot,existing,'queued') returning * into j;
   elsif j.brief is distinct from existing or j.approval_id<>p_approval then
     raise exception 'Use the original approved request or reconcile a new build.';end if;
   if j.stage in ('review','engineering') or j.attempts>=3 then raise exception 'Review this package in Project Work before rebuilding.';end if;
   if j.expires>now() then raise exception 'Already running. Resume after the current lease expires.';end if;
   update private.sphere_private_builds set attempts=attempts+1,updated=now(),
     stage=case when existing->>'motion'='custom' then 'engineering' else 'running' end,
     lease=case when existing->>'motion'='static' then p_lease end,expires=now()+interval '10 minutes'
     where version_id=p_version returning * into j;
 else
   if j.lease is distinct from p_lease or j.approval_id<>p_approval or j.expires<=now() then raise insufficient_privilege;end if;
   if p_action='reserve' and j.expected_version is null and p_input->>'expected_version' ~ '^[a-f0-9]{64}$' then
     j.expected_version:=p_input->>'expected_version';
   elsif p_action='saved' and j.expected_version is not null and j.saved_version is null
     and p_input->>'saved_version' ~ '^[a-f0-9]{64}$' and p_input->>'blocks_sha256' ~ '^[a-f0-9]{64}$'
     and p_input->>'receipt_id'=j.request_id::text and (p_input->>'revision_id')::bigint>0 then
     j.saved_version:=p_input->>'saved_version';j.blocks_sha256:=p_input->>'blocks_sha256';
     j.revision_id:=(p_input->>'revision_id')::bigint;j.receipt_id:=j.request_id;
   elsif p_action='checked' and j.saved_version is not null and
     (select array_agg((x->>'width')::int order by (x->>'width')::int) from jsonb_array_elements(p_input->'report') x)
       =array[360,390,768,1024,1440,1920] and not exists(select from jsonb_array_elements(p_input->'report') x
       where coalesce((x->>'issues')::int,-1)<0 or coalesce((x->>'warnings')::int,-1)<0
       or jsonb_typeof(x->'detail') is distinct from 'string') then
     j.report:=p_input->'report'; j.lease:=null;j.expires:=null;
     j.stage:=case when exists(select from jsonb_array_elements(j.report) x where (x->>'issues')::int>0)
       then case when j.attempts>=3 then 'engineering' else 'issues' end else 'review' end;
   else raise exception 'Invalid build step or receipt.';end if;
   update private.sphere_private_builds set stage=j.stage,expected_version=j.expected_version,
     saved_version=j.saved_version,revision_id=j.revision_id,blocks_sha256=j.blocks_sha256,receipt_id=j.receipt_id,
     report=j.report,lease=j.lease,expires=j.expires,updated=now() where version_id=p_version;
 end if;
 return snapshot||(to_jsonb(j)-'inputs'-'lease'-'brief');
end;$$;
revoke all on function public.sphere_private_build(uuid,text,uuid,uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.sphere_private_build(uuid,text,uuid,uuid,uuid,uuid,jsonb) to authenticated;

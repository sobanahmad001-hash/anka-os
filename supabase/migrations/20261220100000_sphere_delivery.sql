begin;
set local lock_timeout='5s';

-- Checked at each read/write, including after returning from a provider.
create function private.delivery_manager(o uuid,p uuid,a uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.projects j join public.organization_memberships m on m.organization_id=j.organization_id
 join public.organizations z on z.id=j.organization_id and z.status='active'
 where j.id=p and j.organization_id=o and j.archived_at is null and m.status='active' and m.user_id=a and m.member_kind='team'
 and (m.role in ('system_owner','operations_admin') or private.bound_marketing_manager(o,p,a)))
 and auth.jwt()->>'client_id' is null and (auth.role()='service_role' or (auth.role() in ('anka_design_only','authenticated') and a=auth.uid()))
$$;
revoke all on function private.delivery_manager(uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

create table private.delivery_sources(
 project_id uuid primary key references public.projects on delete cascade,
 revision bigint not null, file_key text not null, file_version text not null, catalog jsonb not null,
 checked timestamptz not null default now(), pins jsonb not null default '{}', generation integer not null default 1);
create table private.delivery_brand(
 project_id uuid references public.projects on delete cascade, version integer not null,
 source_revision bigint not null,file_key text not null,file_version text not null,guide text not null, frames jsonb not null,
 approved_by uuid not null,approved_at timestamptz not null default now(),primary key(project_id,version));
create table private.delivery_sync(
 project_id uuid primary key references public.projects on delete cascade, binding uuid not null, revision integer not null,
 enabled boolean not null, actor uuid not null, due timestamptz not null default now(), state text not null default 'queued', lease uuid);
alter table private.delivery_sources enable row level security;
alter table private.delivery_brand enable row level security;
alter table private.delivery_sync enable row level security;
revoke all on private.delivery_sources,private.delivery_brand,private.delivery_sync from public,anon,authenticated,anka_design_only,service_role;

create function public.sphere_delivery(p_project uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid; a uuid:=auth.uid(); f private.work_figma_files; d private.delivery_sources; g private.delivery_brand;
 b private.gsc_property_bindings; e uuid; pages jsonb; selected jsonb; pg uuid; live jsonb; saved jsonb; item jsonb; v integer;
begin
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 if private.delivery_manager(o,p_project,a) is not true then raise insufficient_privilege; end if;
 if p_action <> 'read' then perform pg_advisory_xact_lock(hashtextextended(p_project::text,89)); end if;
 select id into e from public.engagements where project_id=p_project and organization_id=o and status in ('active','planning') order by (status='active') desc,created_at desc limit 1;
 select * into b from private.gsc_property_bindings where project_id=p_project and organization_id=o;
 select w.* into f from private.work_figma_files w join private.work_figma_choices(o,p_project) c on c.id=w.connection_id and c.file_key=w.file_key where w.project_id=p_project;
 select * into d from private.delivery_sources where project_id=p_project and revision=f.revision and file_key=f.file_key;
 select * into g from private.delivery_brand where project_id=p_project order by version desc limit 1;
 if p_action='tracking' then
   if b.id is null or b.revision is distinct from (p_input->>'revision')::integer or b.id is distinct from (p_input->>'binding')::uuid then raise serialization_failure;end if;
   perform private.gsc_active_scope(o,p_project,b.id);
   insert into private.delivery_sync(project_id,binding,revision,enabled,actor) values(p_project,b.id,b.revision,(p_input->>'enabled')::boolean,a)
    on conflict(project_id) do update set binding=excluded.binding,revision=excluded.revision,enabled=excluded.enabled,actor=excluded.actor,due=now(),lease=null,state='queued';
 elsif p_action='brief' then
   pg:=(p_input->>'page')::uuid;
   if length(trim(p_input->>'brief')) not between 1 and 6000 or p_input->>'mode' not in ('targets','none') then raise invalid_parameter_value;end if;
   select * into strict item from private.website_inventory_rows(o,p_project) i where i->>'id'=pg::text;
   selected:='[]';
   if p_input->>'mode'='targets' then
    if coalesce(length(trim(p_input->>'query')),0) not between 1 and 240 or coalesce(length(trim(p_input->>'intent')),0) not between 1 and 250
      or coalesce(length(trim(p_input->>'locale')),0) not between 1 and 60 or coalesce(item->>'url','')='' then raise exception 'Enter a keyword, intent and locale for a page with a URL';end if;
    selected:=jsonb_build_array(jsonb_build_object('role','primary','query',trim(p_input->>'query'),'intent',trim(p_input->>'intent'),'locale',trim(p_input->>'locale')));
   end if;
   update private.website_manual_pages set brief=trim(p_input->>'brief'),organic_mode=p_input->>'mode',targets=selected,revision=revision+1,updated_by=a
     where id=pg and project_id=p_project and revision=(p_input->>'revision')::integer and organic_mode='undecided' and targets='[]'::jsonb;
   if not found then raise exception 'Reopen this page. Existing targeting must be edited from Website.';end if;
 elsif p_action in ('brand','pin') then
   if d.project_id is null or d.generation is distinct from (p_input->>'generation')::integer or d.file_version is distinct from p_input->>'version'
    or d.revision is distinct from (p_input->>'revision')::bigint then raise serialization_failure;end if;
   if p_action='brand' then
    selected:=p_input->'frames';
    if coalesce(length(trim(p_input->>'guide')),0) not between 1 and 6000 or jsonb_array_length(selected) not between 1 and 40
     or selected is null or exists(select from jsonb_array_elements_text(selected) s where not exists(select from jsonb_array_elements(d.catalog->'frames') x where x->>'id'=s and x->>'kind'='brand'))
     or coalesce(g.version,0) is distinct from (p_input->>'previous')::integer then raise exception 'Check brand sources and the current version.';end if;
    insert into private.delivery_brand values(p_project,coalesce(g.version,0)+1,d.revision,d.file_key,d.file_version,trim(p_input->>'guide'),selected,a,now());
   else
    pg:=(p_input->>'page')::uuid;
    if not exists(select from private.website_inventory_rows(o,p_project) i where i->>'id'=pg::text) then raise insufficient_privilege;end if;
    selected:=jsonb_build_object('desktop',p_input->>'desktop','mobile',p_input->>'mobile');
    if p_input->>'desktop'=p_input->>'mobile' or exists(select from jsonb_each_text(selected) s where not exists(
      select from jsonb_array_elements(d.catalog->'frames') x where x->>'kind'='website' and x->>'id'=s.value)
      or exists(select from jsonb_each(d.pins-pg::text) m where s.value in (m.value->>'desktop',m.value->>'mobile'))) then raise invalid_parameter_value;end if;
    update private.delivery_sources set pins=jsonb_set(pins,array[pg::text],selected||jsonb_build_object('version',d.file_version)),generation=generation+1 where project_id=p_project;
   end if;
 elsif p_action is distinct from 'read' then raise invalid_parameter_value;end if;
 if p_action<>'read' then return public.sphere_delivery(p_project);end if;
 select jsonb_build_object('url',t.base_url,'status',c.status,'checked',c.last_checked_at) into live from private.website_publication_targets t
 join public.integration_connections c on c.id=t.connection_id and c.archived_at is null where t.project_id=p_project and t.engagement_id=e order by t.created_at desc limit 1;
 select jsonb_agg(i||jsonb_build_object('seo',(select max(version) from private.page_seo_versions s where s.project_id=p_project and s.page_id=(i->>'id')::uuid),
 'audit',(select checked_at from private.page_seo_audits s where s.project_id=p_project and s.page_id=(i->>'id')::uuid),
 'release',(select jsonb_build_object('outcome',coalesce(r.outcome,'unresolved'),'at',c.created_at)
 from private.website_publication_targets t join private.website_publication_reviews w on w.target_id=t.id
 join private.website_publication_commands c on c.review_id=w.id left join private.website_publication_results r on r.command_id=c.id
 where t.project_id=p_project and t.engagement_id=e and w.snapshot->'pages' @> jsonb_build_array(jsonb_build_object('page_id',i->>'id')) order by c.created_at desc limit 1),
 'work',(select jsonb_agg(l.work_id) from private.website_page_work_links l where l.project_id=p_project and l.page_id=(i->>'id')::uuid)) order by i->>'path') into pages from private.website_inventory_rows(o,p_project) i;
 return jsonb_build_object('org',o,'project',p_project,'engagement',e,'live',live,'pages',coalesce(pages,'[]'),'source',to_jsonb(d),'brand',to_jsonb(g),
 'file',f.file_key,'binding',b.id,'site',b.site,'revision',b.revision,
 'sync',(select to_jsonb(s)-'lease' from private.delivery_sync s where s.project_id=p_project and s.binding=b.id and s.revision=b.revision),
 'import',(select jsonb_build_object('at',j.synced_at,'through',j.end_date,'rows',(select count(*) from private.gsc_import_rows r where r.run_id=j.id and r.query='')) from private.gsc_imports j where j.binding_id=b.id and j.revision=b.revision and j.phase='done' order by j.end_date desc limit 1));
end;$$;
revoke all on function public.sphere_delivery(uuid,text,jsonb) from public,anon;
grant execute on function public.sphere_delivery(uuid,text,jsonb) to authenticated,anka_design_only;
-- The manager already has the content lane. Make them selectable without
-- creating a permanent writer grant or bypassing independent review.
alter function private.team_copy_owners(uuid,uuid) rename to delivery_writers;
create function private.team_copy_owners(p_org uuid,p_project uuid) returns table(id uuid,name text)
language sql stable set search_path='' as $$
 select * from private.delivery_writers(p_org,p_project)
 union
 select g.user_id,coalesce(nullif(trim(f.full_name),''),u.email)::text from private.active_team_managers g
 join auth.users u on u.id=g.user_id left join public.profiles f on f.id=g.user_id
 where g.organization_id=p_org and private.bound_marketing_manager(p_org,p_project,g.user_id)
$$;
revoke all on function private.team_copy_owners(uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Only the assigned project and the current Google property or a candidate
-- created for this engagement are visible in the restricted workspace.
do $patch$
declare fn text;
begin
 fn:=pg_get_functiondef('public.work_figma_settings(uuid,uuid)'::regprocedure);
 fn:=replace(fn,'scope:=public.work_drive_settings(p_org,p_project);',$new$
 if auth.role()='anka_design_only' then
   if private.delivery_manager(p_org,p_project,auth.uid()) is not true then raise insufficient_privilege;end if;
   scope:='{"manage":true}';
 else scope:=public.work_drive_settings(p_org,p_project);end if;$new$);
 fn:=replace(fn,'into choices from private.work_figma_choices(p_org,p_project) c;', 'into choices from private.work_figma_choices(p_org,p_project) c where auth.role()<>''anka_design_only'' or c.id=binding.connection_id;');
 if position('private.delivery_manager' in fn)=0 or position('or c.id=binding.connection_id' in fn)=0 then raise exception 'Unexpected Figma settings';end if; execute fn;
 fn:=pg_get_functiondef('public.finish_project_figma_authorization(uuid,uuid,uuid,bigint,text,text,text,jsonb)'::regprocedure);
 fn:=replace(fn,'p.owner_id=p_actor or role_name','p.owner_id=p_actor or private.delivery_manager(p_org,p_project,p_actor) or role_name');
 if position('private.delivery_manager' in fn)=0 then raise exception 'Unexpected OAuth handler';end if; execute fn;
 fn:=pg_get_functiondef('public.gsc_settings(uuid,uuid)'::regprocedure);
 fn:=replace(fn,'scope:=public.work_drive_settings(p_org,p_project);',$new$
 if auth.role()='anka_design_only' then
  if private.delivery_manager(p_org,p_project,auth.uid()) is not true then raise insufficient_privilege;end if;
  scope:='{"manage":true}';
 else scope:=public.work_drive_settings(p_org,p_project);end if;$new$);
 fn:=replace(fn,'if (scope->>''manage'')::boolean and exists','if auth.role()=''anka_design_only'' or (scope->>''manage'')::boolean and exists');
 fn:=replace(fn,'i.id=c.connection and i.organization_id=p_org;', $new$i.id=c.connection and i.organization_id=p_org
   where auth.role()<>'anka_design_only' or i.id=binding.connection_id or (i.created_by=auth.uid() and exists(
    select from public.integration_connection_engagements m join public.engagements e on e.id=m.engagement_id where m.connection_id=i.id and e.project_id=p_project));$new$);
 if position('private.delivery_manager' in fn)=0 or position('i.created_by=auth.uid()' in fn)=0 then raise exception 'Unexpected Google settings';end if;execute fn;
 fn:=pg_get_functiondef('public.gsc_import_progress(uuid,uuid,uuid,date)'::regprocedure);
 fn:=replace(fn,'perform private.website_read_authorized(p_org,p_project);',$new$
 if auth.role()='anka_design_only' then
  if private.delivery_manager(p_org,p_project,auth.uid()) is not true then raise insufficient_privilege;end if;
 else perform private.website_read_authorized(p_org,p_project);$new$);
 fn:=replace(fn,'ctx:=private.gsc_active_scope','end if;ctx:=private.gsc_active_scope');
 if position('private.delivery_manager' in fn)=0 then raise exception 'Unexpected Google job';end if;execute fn;
end;$patch$;
grant execute on function public.gsc_import_progress(uuid,uuid,uuid,date),public.gsc_settings(uuid,uuid),public.gsc_bind(uuid,uuid,uuid,text,integer),
 public.work_figma_settings(uuid,uuid),public.start_project_figma_authorization(uuid,uuid,bigint,text,text,text) to anka_design_only;

-- Existing pairing internals normally require the owner. This transaction-local
-- marker is installed solely during the service-verified pair operation.
do $patch$
declare fn text:=pg_get_functiondef('private.sphere_bound_transport(uuid,uuid,uuid,uuid)'::regprocedure);
begin
 fn:=replace(fn,'and exists(select from private.website_publication_targets t',$new$and ((
   current_setting('anka.pair_scope',true)=concat_ws('/',o,p,e,a) and private.delivery_manager(o,p,a)
   and exists(select from public.engagements where id=e and organization_id=o and project_id=p and status in ('active','planning')))
  or exists(select from private.website_publication_targets t$new$);
 fn:=replace(fn,'private.sphere_permitted(p,''wordpress'',t.id,a))','private.sphere_permitted(p,''wordpress'',t.id,a)))');
 if position('anka.pair_scope' in fn)=0 then raise exception 'Unexpected transport scope';end if; execute fn;
end;$patch$;
create function public.sphere_finish_pair(o uuid,p uuid,e uuid,a uuid,identity_data jsonb,username_input text,password_input text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.role() is distinct from 'service_role' or private.delivery_manager(o,p,a) is not true or
  not exists(select from public.engagements where id=e and organization_id=o and project_id=p and status in ('active','planning')) then raise insufficient_privilege; end if;
 perform set_config('anka.pair_scope',concat_ws('/',o,p,e,a),true);
 result:=public.save_project_wordpress_publication(o,p,e,a,identity_data,username_input,password_input);
 perform set_config('anka.pair_scope','',true);
 return result;
end;$$;
revoke all on function public.sphere_finish_pair(uuid,uuid,uuid,uuid,jsonb,text,text) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_finish_pair(uuid,uuid,uuid,uuid,jsonb,text,text) to service_role;

create function public.sphere_save_index(o uuid,p uuid,a uuid,rev bigint,file_id text,ver text,idx jsonb,prior integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p::text,89));
 if auth.role() is distinct from 'service_role' or private.delivery_manager(o,p,a) is not true or not exists(
   select from private.work_figma_files w join private.work_figma_choices(o,p) c on c.id=w.connection_id and c.file_key=w.file_key
    where w.project_id=p and w.file_key=file_id and w.revision=rev)
   or coalesce((select generation from private.delivery_sources where project_id=p and revision=rev),0) is distinct from prior
   or octet_length(idx::text)>4000000 then raise serialization_failure;end if;
 insert into private.delivery_sources as d(project_id,revision,file_key,file_version,catalog) values(p,rev,file_id,ver,idx)
  on conflict(project_id) do update set revision=rev,file_key=file_id,file_version=ver,catalog=idx,checked=now(),
  generation=d.generation+1,pins=case when d.revision=rev and d.file_key=file_id then d.pins else '{}'::jsonb end;
end;$$;
revoke all on function public.sphere_save_index(uuid,uuid,uuid,bigint,text,text,jsonb,integer) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_save_index(uuid,uuid,uuid,bigint,text,text,jsonb,integer) to service_role;

create function public.sphere_card_context(p_project uuid,p_kind text,p_source uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid; g private.delivery_brand; f private.work_figma_files; d private.delivery_sources; page jsonb; match jsonb;
begin
 if auth.role() is distinct from 'anka_design_only' or auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 if not exists(select from jsonb_array_elements(public.my_team_queue()) j cross join lateral jsonb_array_elements((j->'cards')||(j->'designs')) x
  where j->>'project_id'=p_project::text and coalesce(x->>'source_id',x->>'id')=p_source::text and coalesce(x->>'source_kind',x->>'kind')=p_kind) then raise insufficient_privilege;end if;
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 select * into f from private.work_figma_files where project_id=p_project;
 select * into d from private.delivery_sources where project_id=p_project and revision=f.revision and file_key=f.file_key;
 select * into g from private.delivery_brand where project_id=p_project order by version desc limit 1;
 if p_kind='page' then
  select i into page from private.website_inventory_rows(o,p_project) i where i->>'id'=p_source::text;
  match:=coalesce(d.pins->p_source::text,d.catalog->'matches'->p_source::text);
  if match->>'version' is distinct from d.file_version then match:=null;end if;
 end if;
 return jsonb_build_object('page',page,'frames',match,'file',d.file_key,'version',d.file_version,
 'stale',g.version is not null and (g.file_version is distinct from d.file_version or g.source_revision is distinct from d.revision),
 'brand',case when g.source_revision=f.revision and g.file_key=f.file_key then to_jsonb(g)-'approved_by' end);
end;$$;
revoke all on function public.sphere_card_context(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.sphere_card_context(uuid,text,uuid) to anka_design_only;
-- Opt-in organization account. Only administrators can use its credentials
-- for a new file. Managers can connect their own file via project consent.
create table private.delivery_figma_default(organization_id uuid primary key references public.organizations,
 project_id uuid not null references public.projects on delete cascade, connection_id uuid not null, provider_user text not null);
alter table private.delivery_figma_default enable row level security;
revoke all on private.delivery_figma_default from public,anon,authenticated,anka_design_only,service_role;
create function public.sphere_figma_default(o uuid,p uuid,operation text default 'read') returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record;
begin
 if auth.role() is distinct from 'authenticated' or private.delivery_manager(o,p,auth.uid()) is not true or not exists(
  select from public.organization_memberships where user_id=auth.uid() and organization_id=o and role in ('system_owner','operations_admin') and status='active') then raise insufficient_privilege;end if;
 if operation='enable' then
  select a.* into strict r from private.project_figma_authorizations a join private.work_figma_files f using(project_id,connection_id,file_key)
   where a.organization_id=o and a.project_id=p;
  insert into private.delivery_figma_default values(o,p,r.connection_id,r.provider_user) on conflict(organization_id) do update set project_id=p,connection_id=excluded.connection_id,provider_user=excluded.provider_user;
 elsif operation='disable' then delete from private.delivery_figma_default where organization_id=o;
 elsif operation is distinct from 'read' then raise invalid_parameter_value;end if;
 return (select jsonb_build_object('project',a.project_id,'connection',a.connection_id,'file',a.file_key)
  from private.delivery_figma_default z join private.project_figma_authorizations a using(organization_id,project_id,connection_id,provider_user)
  join private.work_figma_files f using(project_id,connection_id,file_key)
  join public.projects j on j.id=a.project_id and j.archived_at is null where z.organization_id=o);
end;$$;
revoke all on function public.sphere_figma_default(uuid,uuid,text) from public,anon,anka_design_only,service_role;
grant execute on function public.sphere_figma_default(uuid,uuid,text) to authenticated;
create function public.sphere_bind_default(o uuid,p uuid,a uuid,ref uuid,source_file text,rev bigint,new_file text,label text)
returns void language plpgsql security definer set search_path='' as $$
declare u text; cid uuid; old_user text;
begin
 if auth.role() is distinct from 'service_role' or private.delivery_manager(o,p,a) is not true or new_file !~ '^[A-Za-z0-9]{1,160}$'
  or not exists(select from public.organization_memberships where organization_id=o and user_id=a and role in ('system_owner','operations_admin') and status='active')
  then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(p::text,89));
 select z.provider_user into strict u from private.delivery_figma_default z join private.project_figma_authorizations x using(organization_id,project_id,connection_id,provider_user)
 join private.work_figma_files f using(project_id,connection_id,file_key) join public.integration_connections c on c.id=x.connection_id
 where z.organization_id=o and x.connection_id=ref and x.file_key=source_file and c.status='verified' and c.archived_at is null for share;
 if coalesce((select revision from private.work_figma_files where project_id=p),0) is distinct from rev then raise serialization_failure;end if;
 select connection_id,provider_user into cid,old_user from private.project_figma_authorizations where project_id=p and organization_id=o;
 if old_user is not null and old_user<>u then raise exception 'Use project authorization to change an existing client account.';end if;
 if cid is null then
  cid:=gen_random_uuid();
  insert into public.integration_connections(id,organization_id,provider,display_name,public_config,status,last_checked_at,last_check_status,created_by)
  values(cid,o,'figma','Figma project · '||p,jsonb_build_object('file_key',new_file,'file_name',left(label,160),'project_id',p),'verified',now(),'passed',a);
  insert into private.project_figma_authorizations values(cid,o,p,new_file,u);
 else
  update public.integration_connections set public_config=jsonb_build_object('file_key',new_file,'file_name',left(label,160),'project_id',p),status='verified',last_checked_at=now(),last_check_status='passed',archived_at=null where id=cid and organization_id=o;
  update private.project_figma_authorizations set file_key=new_file where connection_id=cid;
 end if;
 insert into private.work_figma_files values(p,cid,new_file,rev+1) on conflict(project_id) do update set connection_id=excluded.connection_id,file_key=excluded.file_key,revision=excluded.revision;
end;$$;
revoke all on function public.sphere_bind_default(uuid,uuid,uuid,uuid,text,bigint,text,text) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_bind_default(uuid,uuid,uuid,uuid,text,bigint,text,text) to service_role;

-- Run the existing resumable Search Console import on the exact selected binding.
create function public.sphere_delivery_job(job_id uuid default null,result_state text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.delivery_sync; b private.gsc_property_bindings; j private.gsc_imports; last_day date:=(now() at time zone 'America/Los_Angeles')::date-3;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 if job_id is not null then
  if result_state not in ('done','continue','check access') then raise invalid_parameter_value;end if;
  update private.delivery_sync set state=result_state,lease=null,due=now()+case result_state when 'done' then interval '24 hours' when 'continue' then interval '1 minute' else interval '6 hours' end where lease=job_id;
  return null;
 end if;
 select * into s from private.delivery_sync where enabled and due<=now() order by due limit 1 for update skip locked;
 if not found then return null;end if;
 select * into b from private.gsc_property_bindings where id=s.binding and project_id=s.project_id and revision=s.revision for share;
 if not found or private.delivery_manager(b.organization_id,s.project_id,s.actor) is not true or
 not exists(select from private.gsc_choices(b.organization_id,b.project_id) x where x.connection=b.connection_id and x.site=b.site) then
  update private.delivery_sync set state='reconnect',enabled=false where project_id=s.project_id;
  return null;
 end if;
 insert into private.gsc_imports(project_id,binding_id,revision,start_date,end_date) values(s.project_id,b.id,b.revision,last_day-89,last_day) on conflict do nothing;
 select * into strict j from private.gsc_imports where binding_id=b.id and revision=b.revision and end_date=last_day;
 update private.delivery_sync set due=now()+interval '10 minutes',state='importing',lease=gen_random_uuid() where project_id=s.project_id returning * into s;
 return to_jsonb(j)||jsonb_build_object('org',b.organization_id,'site',b.site,'connection',b.connection_id,'lease',s.lease);
end;$$;
revoke all on function public.sphere_delivery_job(uuid,text) from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_delivery_job(uuid,text) to service_role;
create function private.wake_sphere_delivery() returns bigint language plpgsql security definer set search_path='' as $$
declare config private.website_tracking_scheduler;secret text;
begin
 if not exists(select from private.delivery_watch where due<=now()) and not exists(select from private.delivery_sync where enabled and due<=now()) then return null;end if;
 select * into config from private.website_tracking_scheduler where enabled and endpoint like 'https://%.supabase.co/functions/v1/website-tracking';
 if not found then return null;end if;
 select decrypted_secret into strict secret from vault.decrypted_secrets where id=config.secret_id;
 return net.http_post(url:=replace(config.endpoint,'/website-tracking','/sphere-website'),headers:=jsonb_build_object('Content-Type','application/json','x-anka-website-worker',secret),body:='{"action":"tick"}'::jsonb,timeout_milliseconds:=120000);
end;$$;
revoke all on function private.wake_sphere_delivery() from public,anon,authenticated,anka_design_only,service_role;
select cron.schedule('anka-sphere-delivery','*/5 * * * *','select private.wake_sphere_delivery()');
create table private.delivery_watch(project_id uuid primary key references public.projects on delete cascade,
 revision bigint not null,actor uuid not null,due timestamptz not null default now());
alter table private.delivery_watch enable row level security;
revoke all on private.delivery_watch from public,anon,authenticated,anka_design_only,service_role;
create function private.watch_delivery_file() returns trigger language plpgsql security definer set search_path='' as $$
declare a uuid; o uuid;
begin
 delete from private.delivery_watch where project_id=new.project_id;
 select c.created_by,c.organization_id into a,o from public.integration_connections c where c.id=new.connection_id;
 if private.delivery_manager(o,new.project_id,coalesce(auth.uid(),a)) is true then
  insert into private.delivery_watch values(new.project_id,new.revision,coalesce(auth.uid(),a),now());
 end if;
 return new;
end;$$;
revoke all on function private.watch_delivery_file() from public,anon,authenticated,anka_design_only,service_role;
create trigger watch_delivery_file after insert or update on private.work_figma_files for each row execute function private.watch_delivery_file();
create function public.sphere_index_job() returns jsonb language plpgsql security definer set search_path='' as $$
declare w private.delivery_watch; f private.work_figma_files; o uuid;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 select * into w from private.delivery_watch where due<=now() order by due limit 1 for update skip locked;
 if not found then return null;end if;
 update private.delivery_watch set due=now()+interval '24 hours' where project_id=w.project_id;
 select organization_id into o from public.projects where id=w.project_id and archived_at is null;
 if private.delivery_manager(o,w.project_id,w.actor) is not true then return null;end if;
 select * into strict f from private.work_figma_files where project_id=w.project_id and revision=w.revision;
 return jsonb_build_object('org',o,'project',w.project_id,'actor',w.actor,'file',f.file_key,'connection',f.connection_id,'revision',f.revision,
  'generation',coalesce((select generation from private.delivery_sources where project_id=w.project_id and revision=f.revision),0),
  'pages',(select jsonb_agg(jsonb_build_object('id',i->>'id','title',i->>'title','path',i->>'path')) from private.website_inventory_rows(o,w.project_id) i));
end;$$;
revoke all on function public.sphere_index_job() from public,anon,authenticated,anka_design_only;
grant execute on function public.sphere_index_job() to service_role;
do $patch$
declare fn text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
begin
 if strpos(fn,'''/rpc/my_team_queue''')=0 then raise exception 'Unexpected team guard';end if;
 execute replace(fn,'''/rpc/my_team_queue''',$new$'/rpc/my_team_queue','/rpc/sphere_delivery','/rpc/sphere_card_context',
 '/rpc/gsc_settings','/rpc/gsc_bind','/rpc/gsc_import_progress','/rpc/work_figma_settings','/rpc/start_project_figma_authorization'$new$);
end;$patch$;
notify pgrst,'reload schema';
commit;

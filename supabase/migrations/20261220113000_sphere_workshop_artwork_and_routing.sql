do $patch$ declare src text;begin
 select pg_get_functiondef(oid) into strict src from pg_proc where proname='project_role_work' and pronamespace='public'::regnamespace;
 if md5(src)<>'f19e9cf5ba2009c21938548c7e0cbc33' then raise exception 'Review upstream changes to project_role_work';end if;
 src:=replace(src,$was$current_status text; guard jsonb;$was$,$now$current_status text; guard jsonb; destination uuid; seen_request boolean;$now$);
 src:=replace(src,$was$ result:=private.sphere_role_v1(p_project,p_action,p_kind,p_source,p_request,p_previous,p_input);$was$,$now$ if p_action='assign' and p_request is not null and guard->>'designer'=p_input->>'designer'
   and p_input->>'previous_designer' is null and guard->>'version'=p_previous::text and guard->>'copy_approved'=p_previous::text
   and guard->>'approved' is null and guard#>>'{design,id}' is not distinct from p_input->>'design_version'
   and not exists(select from private.team_review_events where request_id=p_request) then
   return jsonb_build_object('action','assign','version',p_previous,'already_assigned',true);
 end if;
 if p_action='approve_copy' then
  seen_request:=exists(select from private.team_review_events where request_id=p_request);
 end if;
 result:=private.sphere_role_v1(p_project,p_action,p_kind,p_source,p_request,p_previous,p_input);
 if p_action='approve_copy' and not seen_request and guard->>'designer' is null
    and guard->>'approved' is null and (guard#>>'{detail,needs_design}')::boolean then
   destination:=nullif(p_input->>'route_to','')::uuid;
   if destination is null and jsonb_array_length(guard->'designers')=1 then
     destination:=(guard#>>'{designers,0,id}')::uuid;
   end if;
   if destination is not null then
     perform private.sphere_role_v1(p_project,'assign',p_kind,p_source,gen_random_uuid(),p_previous,
       jsonb_build_object('design_version',p_input->'design_version','designer',destination,'previous_designer',null));
     result:=result||jsonb_build_object('routed',destination);
   elsif p_input->>'require_route'='true' then
     raise exception 'Choose an active project designer before approving.';
   end if;
 end if;$now$);
 execute src;end;$patch$;
create table private.sphere_artwork (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 brand_version integer not null, frame text not null, title text not null,
 png bytea not null check(octet_length(png) between 32 and 2097152), layout jsonb not null,
 approved_by uuid not null, approved_at timestamptz not null default now(), retired_at timestamptz
);
create unique index one_active_frame on private.sphere_artwork(project_id,brand_version,frame) where retired_at is null;
alter table private.sphere_artwork enable row level security;
revoke all on private.sphere_artwork from public,anon,authenticated,anka_design_only,service_role;
-- Source version, active role and project are resolved on every retrieval.
create function public.sphere_artwork(p_project uuid,p_action text default 'list',p_input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $f$
declare a uuid:=auth.uid(); o uuid; manager boolean; g private.delivery_brand; d private.delivery_sources;
 art private.sphere_artwork; raw bytea; box jsonb; frame_id text; label text; metadata jsonb; w bigint; h bigint;
begin
 if a is null or auth.jwt()->>'client_id' is not null or coalesce(auth.role(),'') not in ('authenticated','anka_design_only')
  or octet_length(p_input::text)>2800000 then raise insufficient_privilege;end if;
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 manager:=private.delivery_manager(o,p_project,a) is true;
 if not manager and (auth.role()<>'anka_design_only' or not exists(
  select from public.my_project_work_roles() r where r.project_id=p_project and r.lanes&&array['design','marketing'])) then raise insufficient_privilege;end if;
 if p_action in ('approve','retire') then
  if not manager then raise insufficient_privilege;end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text,89));
 end if;
 select * into g from private.delivery_brand where project_id=p_project order by version desc limit 1;
 select s.* into d from private.delivery_sources s join private.work_figma_files f on f.project_id=s.project_id and f.revision=s.revision and f.file_key=s.file_key
 join public.integration_connections c on c.id=f.connection_id and c.organization_id=o and c.status='verified' and c.archived_at is null
 where s.project_id=p_project and s.file_key=g.file_key and s.file_version=g.file_version and s.revision=g.source_revision;
 if not found then
  if p_action='list' then return '{"current":false,"items":[]}'::jsonb;end if;
  raise exception 'Review and approve the current Figma source.';
 end if;
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'frame',t.frame,'title',t.title,'layout',t.layout,'approved_at',t.approved_at) order by t.title),'[]') into metadata
  from private.sphere_artwork t where t.project_id=p_project and t.brand_version=g.version and t.retired_at is null;
  return jsonb_build_object('current',true,'items',metadata,'brand',g.version,'file',g.file_key,'version',g.file_version,'guide',g.guide,
   'frames',(select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','name',x->>'name')),'[]') from jsonb_array_elements(d.catalog->'frames') x where g.frames ? (x->>'id')));
 end if;
 if g.version is distinct from (p_input->>'brand')::integer then raise serialization_failure;end if;
 if p_action='approve' then
  frame_id:=p_input->>'frame';label:=trim(p_input->>'title');box:=p_input->'layout';
  if not coalesce(g.frames ? frame_id,false) or not exists(select from jsonb_array_elements(d.catalog->'frames') x where x->>'id'=frame_id and x->>'kind'='brand')
    or coalesce(length(label),0) not between 1 and 100 or jsonb_typeof(box) is distinct from 'object'
    or octet_length(box::text)>800 or p_input->>'confirmed' is distinct from 'true'
    or not coalesce((box->>'x')::integer between 0 and 95 and (box->>'y')::integer between 0 and 95 and
     (box->>'width')::integer between 5 and 100-(box->>'x')::integer and (box->>'height')::integer between 5 and 100-(box->>'y')::integer
     and (box->>'color')~'^#[0-9a-fA-F]{6}$' and box->>'font' in ('Arial','Georgia','Trebuchet MS','Verdana','Plus Jakarta Sans','Valley Sans')
     and box->>'align' in ('left','center','right'),false) then raise invalid_parameter_value;end if;
  raw:=decode(p_input->>'png','base64');
  if substring(raw from 1 for 16) is distinct from decode('89504e470d0a1a0a0000000d49484452','hex') then raise invalid_parameter_value;end if;
  w:=('x'||encode(substring(raw from 17 for 4),'hex'))::bit(32)::bigint;
  h:=('x'||encode(substring(raw from 21 for 4),'hex'))::bit(32)::bigint;
  if w not between 128 and 4096 or h not between 128 and 4096 or w*h>12000000 then raise invalid_parameter_value;end if;
  select * into art from private.sphere_artwork where project_id=p_project and brand_version=g.version and frame=frame_id and retired_at is null;
  if found and art.png=raw and art.title=label and art.layout=box then return to_jsonb(art.id);end if;
  if art.id is distinct from (p_input->>'previous')::uuid then raise serialization_failure;end if;
  update private.sphere_artwork set retired_at=now() where id=art.id;
  insert into private.sphere_artwork(project_id,brand_version,frame,title,png,layout,approved_by)
   values(p_project,g.version,frame_id,label,raw,box,a) returning * into art;
  return to_jsonb(art.id);
 end if;
 select * into strict art from private.sphere_artwork where project_id=p_project and id=(p_input->>'id')::uuid and brand_version=g.version and retired_at is null;
 if p_action='retire' then
  update private.sphere_artwork set retired_at=now() where id=art.id;
  return to_jsonb(art.id);
 elsif p_action='read' then
  return jsonb_build_object('id',art.id,'png',replace(encode(art.png,'base64'),chr(10),''),'layout',art.layout);
 end if;
 raise invalid_parameter_value;
end;$f$;
revoke all on function public.sphere_artwork(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.sphere_artwork(uuid,text,jsonb) to authenticated,anka_design_only;

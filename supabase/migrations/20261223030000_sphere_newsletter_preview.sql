begin;
set local lock_timeout='5s';

-- Append-only presentation history. Copy stays on its Project Work version.
create table private.sphere_newsletter_revisions (
 project_id uuid not null references public.projects(id) on delete cascade,
 kind text not null, source uuid not null, revision int not null check(revision>0),
 format text not null check(format in ('plain','html')),
 design jsonb not null, version uuid, editor uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(project_id,kind,source,revision)
);
alter table private.sphere_newsletter_revisions enable row level security;
revoke all on private.sphere_newsletter_revisions from public,anon,authenticated,anka_design_only,anka_sales_only,service_role;

-- Keep the existing permissions, copy/service checks, release workflow and calendar intact.
alter function public.sphere_email(uuid,text,uuid,text,jsonb) set schema private;
revoke all on function private.sphere_email(uuid,text,uuid,text,jsonb)
 from public,anon,authenticated,anka_design_only,anka_sales_only,service_role;

create function public.sphere_email(p_project uuid,p_kind text,p_source uuid,p_action text default 'read',p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb; org uuid; project_label text; last_layout private.sphere_newsletter_revisions;
 mode text:=p_input->>'format'; d jsonb:=p_input->'design'; target text;
begin
 if p_action='calendar' then return private.sphere_email(p_project,p_kind,p_source,p_action,p_input); end if;
 select organization_id,name into org,project_label from public.projects where id=p_project;
 -- Serialize format changes with all mutations and worker claims under the existing org lock.
 if p_action<>'read' then perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0)); end if;
 -- Read authorizes the active owner or assigned manager and checks the exact email card.
 result:=private.sphere_email(p_project,p_kind,p_source,'read','{}');
 select * into last_layout from private.sphere_newsletter_revisions
 where project_id=p_project and kind=p_kind and source=p_source order by revision desc limit 1;
 if p_action='layout' then
   if coalesce(result#>>'{campaign,state}','draft') not in ('draft','blocked','cancelled') then
     raise exception 'Format is locked for this campaign. Review its release first.';
   end if;
   if (p_input->>'layout_revision')::int is distinct from coalesce(last_layout.revision,0) then
     raise exception 'Refresh the latest saved layout before editing.';
   end if;
   if (p_input->>'version')::uuid is distinct from (result->>'version')::uuid then
     raise exception 'Refresh the approved copy before saving this layout.';
   end if;
   if mode='html' then
     if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>16000 then raise exception 'Invalid layout.';end if;
     if d-array['brand','headline','color','preheader','button','url']::text[] <> '{}'::jsonb
       or not (d ?& array['brand','headline','color','preheader','button','url'])
       or exists(select from jsonb_each(d) where jsonb_typeof(value)<>'string' or (value#>>'{}') ~ '[[:cntrl:]]')
       or length(trim(d->>'brand')) not between 1 and 100 or length(d->>'brand')>100
       or length(trim(d->>'headline')) not between 1 and 160 or length(d->>'headline')>160
       or length(d->>'preheader')>160 or (d->>'color') !~ '^#[0-9a-fA-F]{6}$'
       then raise exception 'Check newsletter branding and headline.';end if;
     target:=d->>'url';
     if target<>'' or d->>'button'<>'' then
       if length(trim(d->>'button'))<1 or length(d->>'button')>50 or length(target)>2048
          or target !~ '^https://([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?[.])+[a-zA-Z]{2,63}([/?#][^[:space:]"<>''\\]*)?$'
          then raise exception 'Check the button label and HTTPS link.';end if;
     end if;
   elsif mode='plain' and last_layout.format='html' then
     d:=last_layout.design;
   else raise exception 'Choose a valid layout.';end if;
   insert into private.sphere_newsletter_revisions(project_id,kind,source,revision,format,design,version,editor)
     values(p_project,p_kind,p_source,coalesce(last_layout.revision,0)+1,mode,d,(result->>'version')::uuid,auth.uid())
     returning * into last_layout;
 elsif p_action<>'read' then
   if p_action in ('save','approve','schedule') and
     (last_layout.format='html' or coalesce(mode,'plain')<>'plain') then
     raise exception 'HTML newsletters are preview only. Switch to plain text first.';
   end if;
   -- The legacy mutation returns a fresh read through this public entry point.
   return private.sphere_email(p_project,p_kind,p_source,p_action,p_input);
 end if;
 return result||jsonb_build_object('project_name',project_label,'layout',case when last_layout.revision is not null then
   jsonb_build_object('format',last_layout.format,'revision',last_layout.revision,'design',last_layout.design,
     'version',last_layout.version,'recorded_at',last_layout.recorded_at) end);
end $$;
revoke all on function public.sphere_email(uuid,text,uuid,text,jsonb) from public,anon,service_role,anka_sales_only;
grant execute on function public.sphere_email(uuid,text,uuid,text,jsonb) to authenticated,anka_design_only;
commit;

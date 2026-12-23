-- Keep planning of existing inventory separate from creation of new service packages.
create or replace function private.production_tracks(o uuid)
returns table(code text,label text,service_id uuid,item_type text)
language sql stable set search_path='' as $$
 select * from private.sphere_services(o)
 union all
 select case c.slug when 'brand_visual_identity' then 'identity' else 'email' end,c.name,c.id,
        case c.slug when 'brand_visual_identity' then 'brand' else 'activity' end
 from public.service_catalog c where c.organization_id=o and c.is_active
 and c.slug in ('setup_marketing_email_campaign_distribution','brand_visual_identity')
$$;
revoke all on function private.production_tracks(uuid) from public,anon,authenticated,anka_design_only,service_role;

create or replace function private.production_channel(p uuid,k text,c uuid)
returns text language sql stable set search_path='' as $$
 select coalesce((select m.channel from private.marketing_activity_details m
  where m.project_id=p and m.record_kind=k and m.record_id=c limit 1),
 (select i.channel from private.sphere_plan_items i
  where i.project_id=p and i.source_kind=k and i.source_id=c limit 1))
$$;
revoke all on function private.production_channel(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Retain each existing RPC's ACLs, access checks, locking and request replay.
do $patch$
declare f text; fn regprocedure;
begin
 foreach fn in array array['private.production_snapshot(uuid)'::regprocedure,'private.sphere_manager_context(uuid)'::regprocedure] loop
   f:=pg_get_functiondef(fn);
   if strpos(f,'private.sphere_services(')=0 then raise exception 'Recheck project scope mapping';end if;
   f:=replace(f,'private.sphere_services(','private.production_tracks(');
   if fn='private.production_snapshot(uuid)'::regprocedure then
     f:=replace(f,$a$'writer',a.assignee$a$,$b$'channel',private.production_channel(p,s.kind,s.id),
       'track',case when private.production_channel(p,s.kind,s.id)='email' then 'email' else 'organic' end,
       'writer',a.assignee$b$);
     if strpos(f,'private.production_channel')=0 then raise exception 'Recheck inventory projection';end if;
   end if;
   execute f;
 end loop;

 f:=pg_get_functiondef('private.production_wait(uuid,text,uuid,boolean)'::regprocedure);
 -- Preserve gates for legacy organic plans, including their existing email work.
 f:=replace(f,$a$and r.active->'tracks' ? 'organic'$a$,$b$and (r.active->'tracks' ? 'organic'
    or (r.active->'tracks' ? 'email' and private.production_channel(p,k,c)='email'))$b$);
 if strpos(f,'private.production_channel')=0 then raise exception 'Recheck activity gate';end if;
 execute f;

 f:=pg_get_functiondef('public.sphere_production(uuid,text,jsonb)'::regprocedure);
 f:=replace(f,$a$entry->>'type'='activity' and not live->'tracks'?'organic'$a$,
 $b$entry->>'type'='activity' and (not (live->'tracks' ? (entry->>'track'))
       or not exists(select from jsonb_array_elements(snapshot->'services') x where x->>'id'=entry->>'track'))$b$);
 -- Channel-only changes do not invalidate unrelated website approvals.
 f:=replace(f,$a$v->'models',v->'tracks',v->'answers'$a$,$b$v->'models',(v->'tracks')-'email',v->'answers'$b$);
 f:=replace(f,$a$live->'models',live->'tracks',live->'answers'$a$,$b$live->'models',(live->'tracks')-'email',live->'answers'$b$);
 if strpos(f,$a$entry->>'track'$a$)=0 or strpos(f,$a$(live->'tracks')-'email'$a$)=0
 or strpos(f,$a$(v->'tracks')-'email'$a$)=0 then raise exception 'Recheck assignment validation';end if;
 execute f;

 -- Only explicitly selected calendar items receive a new assignment. Keep legacy
 -- routing of existing shared items and unfinished page and guideline briefs.
 f:=pg_get_functiondef('private.sphere_route_open_work(uuid)'::regprocedure);
 if strpos(f,$a$or (tracks?'organic' and exists$a$)=0 then raise exception 'Recheck automatic routing';end if;
 f:=replace(f,$a$or (tracks?'organic' and exists$a$,$b$or (b.version_id is not null and tracks?'organic' and exists$b$);
 execute f;
end;$patch$;

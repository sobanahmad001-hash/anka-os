begin;
set local lock_timeout='5s';

-- Keep the index separate from the immutable originals, whose evidence includes image data.
create table private.website_figma_history (
 id uuid primary key references private.project_shared_chat_messages(id) on delete cascade,
 organization_id uuid not null,
 project_id uuid not null,
 page_id text not null,
 author_id uuid not null,
 created_at timestamptz not null,
 evidence jsonb not null
);
create index website_figma_history_project on private.website_figma_history
 (organization_id,project_id,created_at desc,id desc);
create index website_figma_history_page on private.website_figma_history
 (organization_id,project_id,page_id,created_at desc,id desc);
alter table private.website_figma_history enable row level security;
revoke all on private.website_figma_history from public,anon,authenticated,anka_design_only,service_role;

create function private.website_figma_history_summary(e jsonb) returns jsonb
language sql immutable strict set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object(
  'action',e->>'action','page_id',e->>'page_id','version_id',e->>'version_id',
  'checksum',e->>'checksum','file_version',e#>>'{build,source,file_version}'))
$$;
revoke all on function private.website_figma_history_summary(jsonb) from public,anon,authenticated,anka_design_only,service_role;

create function private.sync_website_figma_history() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.channel='website' and new.evidence->>'action' in ('website_figma_build','website_figma_build_approval','website_figma_build_receipt') and new.evidence->>'page_id' is not null then
  insert into private.website_figma_history(id,organization_id,project_id,page_id,author_id,created_at,evidence)
  values(new.id,new.organization_id,new.project_id,new.evidence->>'page_id',new.author_id,new.created_at,private.website_figma_history_summary(new.evidence))
  on conflict(id) do update set organization_id=excluded.organization_id,project_id=excluded.project_id,page_id=excluded.page_id,
   author_id=excluded.author_id,created_at=excluded.created_at,evidence=excluded.evidence;
 elsif tg_op='UPDATE' then
  delete from private.website_figma_history where id=new.id;
 end if;
 return null;
end;$$;
revoke all on function private.sync_website_figma_history() from public,anon,authenticated,anka_design_only,service_role;
create trigger sync_website_figma_history after insert or update on private.project_shared_chat_messages
 for each row execute function private.sync_website_figma_history();

insert into private.website_figma_history(id,organization_id,project_id,page_id,author_id,created_at,evidence)
 select id,organization_id,project_id,evidence->>'page_id',author_id,created_at,private.website_figma_history_summary(evidence)
 from private.project_shared_chat_messages where channel='website'
 and evidence->>'action' in ('website_figma_build','website_figma_build_approval','website_figma_build_receipt') and evidence->>'page_id' is not null;

create function public.website_figma_history(p_org uuid,p_project uuid,p_page uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 if p_page is not null then perform private.work_asset_card(p_org,p_project,'page',p_page,false); end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'author_id',h.author_id,'created_at',h.created_at,'evidence',h.evidence)
   order by h.created_at desc,h.id desc),'[]') from private.website_figma_history h
   where h.organization_id=p_org and h.project_id=p_project and (p_page is null or h.page_id=p_page::text));
end;$$;
revoke all on function public.website_figma_history(uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.website_figma_history(uuid,uuid,uuid) to authenticated;

create or replace function private.website_figma_bound_source(p_org uuid,p_project uuid,p_page uuid,p_version uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source private.project_shared_chat_messages; page jsonb; settings jsonb;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or p_page is null then raise insufficient_privilege; end if;
 perform private.project_shared_chat_access(p_org,p_project,'website');
 perform private.website_read_authorized(p_org,p_project);
 perform private.work_asset_card(p_org,p_project,'page',p_page,false);
 select * into strict source from private.project_shared_chat_messages where id=p_version and organization_id=p_org and project_id=p_project and channel='website' and evidence->>'action'='website_figma_build' and evidence->>'page_id'=p_page::text;
 select x into page from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 settings:=public.work_figma_settings(p_org,p_project);
 if page is null or source.evidence->'page_revision' is distinct from page->'revision' or source.evidence->>'page_url' is distinct from page->>'url'
  or source.evidence->'binding_revision' is distinct from settings->'revision' or source.evidence#>>'{build,source,file_key}' is distinct from settings#>>'{file,file_key}' or source.evidence->>'connection_id' is distinct from settings#>>'{file,id}' then raise exception 'Page or Figma connection changed; import and review again'; end if;
 if not exists(select from private.website_page_work_links where project_id=p_project and page_id=p_page and kind='engagement_work_item' and work_id::text=source.evidence->>'work_item_id') then raise insufficient_privilege; end if;
 return to_jsonb(source);
exception when no_data_found then raise insufficient_privilege;
end;$$;

revoke all on function private.website_figma_bound_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
notify pgrst,'reload schema';
commit;

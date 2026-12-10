-- Disposable local database dependencies, not an application migration.
create schema auth;create schema private;create schema extensions;
create extension pgcrypto with schema extensions;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
create table public.projects(id uuid,organization_id uuid,owner_id uuid,archived_at timestamptz);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
create table private.test_pages(project_id uuid,page jsonb);
create table private.website_page_work_links(project_id uuid,page_id uuid,kind text,work_id uuid);
create table private.project_shared_chat_messages(id uuid primary key,organization_id uuid,project_id uuid,channel text,author_id uuid,body text,role text,evidence jsonb,created_at timestamptz default clock_timestamp());
create table private.test_figma(project_id uuid,settings jsonb);
create table private.hybrid_wordpress_draft_targets(id uuid,organization_id uuid,project_id uuid,card_kind text,card_id uuid,user_id uuid,revoked_at timestamptz,verified_at timestamptz,verified_by uuid,base_url text,site_id uuid,active boolean default true);
create function private.website_read_authorized(o uuid,p uuid) returns uuid language plpgsql as $$begin if auth.uid() is null or not exists(select from public.projects where id=p and organization_id=o and owner_id=auth.uid()) then raise insufficient_privilege;end if;return auth.uid();end$$;
create function private.website_write_authorized(o uuid,p uuid) returns uuid language sql as $$select private.website_read_authorized(o,p)$$;
create function private.project_shared_chat_access(o uuid,p uuid,c text) returns uuid language sql as $$select private.website_read_authorized(o,p)$$;
create function private.website_inventory_rows(o uuid,p uuid) returns setof jsonb language sql as $$select page from private.test_pages where project_id=p$$;
create function private.work_asset_card(o uuid,p uuid,k text,c uuid,w boolean) returns uuid language plpgsql as $$begin
 perform private.website_read_authorized(o,p);
 if not ((k='page' and exists(select from private.test_pages where project_id=p and page->>'id'=c::text)) or(k='engagement_work_item' and exists(select from private.website_page_work_links where project_id=p and work_id=c)))then raise insufficient_privilege;end if;return c;end$$;
create function public.work_figma_settings(o uuid,p uuid) returns jsonb language plpgsql as $$begin perform private.website_read_authorized(o,p);return(select settings from private.test_figma where project_id=p);end$$;
create function private.website_design_active_draft_grant(t private.hybrid_wordpress_draft_targets) returns boolean language sql as $$select t.active$$;

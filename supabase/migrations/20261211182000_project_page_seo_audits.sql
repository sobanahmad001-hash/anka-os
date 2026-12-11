-- Exact-page observations. Only the authenticated worker can write results.
create table private.page_seo_audits (
 project_id uuid not null references public.projects(id) on delete cascade,
 page_id uuid not null, url text not null, requested_by uuid not null,
 due_at timestamptz, claim uuid, lease_until timestamptz, checked_at timestamptz,
 snapshot jsonb, primary key(project_id,page_id)
);
alter table private.page_seo_audits enable row level security;
revoke all on private.page_seo_audits from public,anon,authenticated;
create index page_seo_audits_due on private.page_seo_audits(due_at) where due_at is not null;

create function public.claim_page_seo_audit(p_org uuid,p_project uuid,p_page uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a private.page_seo_audits; item jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 if p_project is null then
  select * into a from private.page_seo_audits where due_at<=now() and (lease_until is null or lease_until<now())
   order by due_at limit 1 for update skip locked;
  if not found then return null;end if;
  p_project:=a.project_id;p_page:=a.page_id;p_actor:=a.requested_by;
  select organization_id into p_org from public.projects where id=p_project;
  update private.page_seo_audits set due_at=null where project_id=p_project and page_id=p_page;
  begin perform private.reporting_refresh_admin(p_org,p_project,p_actor);
  exception when insufficient_privilege then return null;end;
 else
  perform private.reporting_refresh_admin(p_org,p_project,p_actor);
 end if;
 select x into item from private.website_inventory_rows(p_org,p_project)x where x->>'id'=p_page::text;
 if item is null or coalesce(item->>'url','') not like 'https://%' or (a.url is not null and a.url<>item->>'url') then return null;end if;
 insert into private.page_seo_audits(project_id,page_id,url,requested_by,claim,lease_until)
 values(p_project,p_page,item->>'url',p_actor,gen_random_uuid(),now()+interval '100 seconds')
 on conflict(project_id,page_id) do update set url=excluded.url,requested_by=p_actor,claim=excluded.claim,lease_until=excluded.lease_until,
 snapshot=case when page_seo_audits.url=excluded.url then page_seo_audits.snapshot end,due_at=null
 where (page_seo_audits.lease_until is null or page_seo_audits.lease_until<now())
 and (a.page_id is not null or page_seo_audits.checked_at is null or page_seo_audits.checked_at<now()-interval '60 seconds')
 returning * into a;
 if not found then return null;end if;
 return jsonb_build_object('project',p_project,'page',p_page,'claim',a.claim,'url',a.url);
end;$$;

create function public.finish_page_seo_audit(p_project uuid,p_page uuid,p_claim uuid,p_snapshot jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare a private.page_seo_audits; org uuid;
begin
 if auth.role() is distinct from 'service_role' then raise insufficient_privilege;end if;
 select organization_id into org from public.projects where id=p_project;
 select * into strict a from private.page_seo_audits where project_id=p_project and page_id=p_page and claim=p_claim and lease_until>now() for update;
 perform private.reporting_refresh_admin(org,p_project,a.requested_by);
 if p_snapshot->>'url' is distinct from a.url or octet_length(p_snapshot::text)>160000 or not exists(
 select from private.website_inventory_rows(org,p_project)x where x->>'id'=p_page::text and x->>'url'=a.url) then return false;end if;
 update private.page_seo_audits set snapshot=p_snapshot,checked_at=now(),claim=null,lease_until=null
 where project_id=p_project and page_id=p_page;
 return true;
end;$$;
revoke all on function public.claim_page_seo_audit(uuid,uuid,uuid,uuid),public.finish_page_seo_audit(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_page_seo_audit(uuid,uuid,uuid,uuid),public.finish_page_seo_audit(uuid,uuid,uuid,jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.website_page_health(p_org uuid, p_project uuid, p_pages uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb:='[]';item jsonb;q private.website_observation_queue;a private.page_seo_audits;
begin
 for item in select x from jsonb_array_elements(public.website_page_health_before_tracking(p_org,p_project,p_pages))x loop
  select * into q from private.website_observation_queue where project_id=p_project and page_id=(item->>'id')::uuid;
  if found then
   item:=item||jsonb_build_object('observation',jsonb_build_object('state',q.last_state,'checkedAt',q.last_checked,'changedAt',q.last_changed,'nextCheck',q.next_check));
   if q.latest_snapshot is not null and q.url=item->>'url' then
    item:=item||jsonb_build_object('source',jsonb_build_object('url',q.url,'meta',q.latest_snapshot,'serviceObserved',true,'observedAt',q.last_observed));
   end if;
  end if;
  select * into a from private.page_seo_audits where project_id=p_project and page_id=(item->>'id')::uuid and url=item->>'url';
  if found and a.snapshot is not null then
   item:=item||jsonb_build_object('targets',(select private.website_table_targets(x) from private.website_inventory_rows(p_org,p_project)x where x->>'id'=item->>'id'),'audit',jsonb_build_object('checkedAt',a.checked_at,'state',a.snapshot->>'state','pending',a.due_at is not null));
   if a.snapshot->>'state'='observed' and (q.last_changed is null or q.last_changed<=a.checked_at) then
    item:=item||jsonb_build_object('source',jsonb_build_object('url',a.url,'meta',a.snapshot,'observedAt',a.checked_at));
   end if;
  end if;
  result:=result||jsonb_build_array(item);
 end loop;
 return result;
end;$function$;


-- Queue fresh public observations after a successful Anka publish or a changed monitored page.
create function private.queue_changed_page_audit() returns trigger language plpgsql security definer set search_path='' as $$
declare org uuid; project uuid; actor uuid; origin text; target uuid;
begin
 if tg_table_name='website_publication_results' then
  if new.outcome<>'succeeded' then return new;end if;
  select t.organization_id,t.project_id,c.created_by,rtrim(t.base_url,'/') into org,project,actor,origin
   from private.website_publication_commands c join private.website_publication_reviews r on r.id=c.review_id
   join private.website_publication_targets t on t.id=r.target_id where c.id=new.command_id;
 else
  if new.snapshot->>'state' is distinct from 'observed' then return new;end if;
  target:=new.page_id;
  select s.organization_id,s.project_id,s.created_by into org,project,actor from private.website_observation_schedules s where s.project_id=new.project_id and enabled;
 end if;
 if project is null then return new;end if;
 insert into private.page_seo_audits(project_id,page_id,url,requested_by,due_at)
 select project,(x->>'id')::uuid,x->>'url',actor,now() from private.website_inventory_rows(org,project)x
 where x->>'url' like 'https://%' and ((target is not null and x->>'id'=target::text) or (origin is not null and split_part(x->>'url','/',3)=split_part(origin,'/',3)))
 on conflict(project_id,page_id) do update set due_at=now(),requested_by=excluded.requested_by,url=excluded.url,
 snapshot=case when page_seo_audits.url=excluded.url then page_seo_audits.snapshot end;
 return new;
exception when others then raise warning 'Could not queue page audit: %',sqlstate;return new;
end;$$;
revoke all on function private.queue_changed_page_audit() from public,anon,authenticated;
create trigger website_release_audit after insert on private.website_publication_results for each row execute function private.queue_changed_page_audit();
create trigger website_changed_audit after insert on private.website_observation_history for each row execute function private.queue_changed_page_audit();

create function private.wake_page_audits() returns void language plpgsql security definer set search_path='' as $$
declare config private.website_tracking_scheduler; secret text;
begin
 if not exists(select from private.page_seo_audits where due_at<=now() and (lease_until is null or lease_until<now())) then return;end if;
 select * into config from private.website_tracking_scheduler where enabled and endpoint ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/website-tracking$';
 if not found then return;end if;
 select decrypted_secret into strict secret from vault.decrypted_secrets where id=config.secret_id;
 perform net.http_post(url:=replace(config.endpoint,'/website-tracking','/website-seo-audit'),headers:=jsonb_build_object('Content-Type','application/json','x-anka-website-worker',secret),body:='{"action":"tick"}'::jsonb,timeout_milliseconds:=120000);
end;$$;
revoke all on function private.wake_page_audits() from public,anon,authenticated;
select cron.schedule('anka-page-seo-audit','*/5 * * * *','select private.wake_page_audits()');
notify pgrst,'reload schema';

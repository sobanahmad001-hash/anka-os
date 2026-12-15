begin;
set local lock_timeout='5s';

-- Share a retained, submitted card file, never a designer's generation job.
-- Public dispatch still uses the existing destination and provider receipts.
alter table private.marketing_destination_deliveries
  add column team_copy uuid references private.work_content_versions(id),
  add column team_design uuid references public.deliverable_versions(id),
  add column team_delegated boolean not null default false,
  add column team_dispatcher uuid references auth.users(id),
  add column team_authorization uuid unique;
create index team_delivery_activity on private.marketing_destination_deliveries(project_id,record_kind,record_id)
  where state in ('sending','unknown','scheduled','submitted');

create function private.team_marketer(p_org uuid,p_project uuid,p_actor uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(
   select from private.project_work_roles r
   join public.projects p on p.id=r.project_id and p.archived_at is null
   join public.organizations o on o.id=p.organization_id and o.status='active'
   join public.organization_memberships m on m.user_id=r.user_id and m.organization_id=o.id
     and m.status='active' and m.member_kind='team' and m.role='contributor'
   join auth.users u on u.id=r.user_id and u.raw_app_meta_data->>'workspace_scope'='design'
   where o.id=p_org and p.id=p_project and r.user_id=p_actor and r.lane='marketing'
 )
$$;

create function private.team_file_read(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and auth.role() in ('authenticated','anka_design_only') and auth.jwt()->>'client_id' is null and exists(
   select from public.files f
   join public.deliverable_versions v on v.file_id=f.id and v.project_id=f.project_id
   join private.design_card_versions d on d.version_id=v.id and d.project_id=f.project_id and d.card_kind='project_task'
   join private.design_assignment_sources s on s.task_id=d.card_id and s.project_id=d.project_id
   left join private.project_work_briefs b on b.project_id=s.project_id and b.source_kind=s.source_kind and b.source_id=s.source_id
   where f.storage_path=p_path and f.storage_bucket='work-card-files' and f.archived_at is null
     and v.review_status in ('ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published')
     and (private.team_manager_allowed(f.organization_id,f.project_id,auth.uid())
       or (s.source_kind in ('project_task','engagement_work_item') and b.approved_design_version=v.id
          and b.approved_version=b.version_id and b.copy_approved_version=b.version_id and b.ready and v.review_status<>'ready_for_internal_review'
          and private.team_marketer(f.organization_id,f.project_id,auth.uid())))
 )
$$;
revoke all on function private.team_marketer(uuid,uuid,uuid),private.team_file_read(text) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function private.team_file_read(text) to authenticated,anka_design_only;
-- Preserve the restrictive write policy. Expand only reads of selected objects.
alter policy designer_card_object_boundary on storage.objects using (
 bucket_id='work-card-files' and (private.design_card_file_allowed(name,false) or private.team_file_read(name))
) with check (bucket_id='work-card-files' and private.design_card_file_allowed(name,true));
create policy team_review_card_file on storage.objects for select to authenticated
 using(bucket_id='work-card-files' and private.team_file_read(name));

-- No public file ID or generated job is accepted as input. Resolve the full chain
-- activity -> assignment -> approved design -> exact copy -> retained card file.
create function private.team_package(p_project uuid,p_kind text,p_card uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('copy',b.version_id,'copy_number',c.version,'caption',c.body,
    'design',v.id,'design_number',v.version_number,'file',case when f.id is not null then
    jsonb_build_object('filename',f.file_name,'bucket',f.storage_bucket,'path',f.storage_path,
      'byte_length',f.size_bytes,'mime_type',f.mime_type,'checksum',f.checksum) end)
 from private.project_work_briefs b
 join private.work_content_versions c on c.project_id=b.project_id and c.id=b.version_id
 left join private.design_assignment_sources s on s.project_id=b.project_id and s.source_kind=b.source_kind and s.source_id=b.source_id
 left join private.design_card_versions d on d.card_kind='project_task' and d.card_id=s.task_id
    and d.project_id=s.project_id and d.version_id=b.approved_design_version
 left join private.project_team_design_inputs i on i.design_version=d.version_id and i.copy_version=c.id
 left join public.deliverable_versions v on v.id=i.design_version and v.project_id=b.project_id
    and v.review_status in ('ready_for_client_review','client_reviewing','client_approved','delivered_published')
 left join public.files f on f.id=v.file_id and f.project_id=b.project_id and f.archived_at is null
    and f.storage_bucket='work-card-files' and f.mime_type in ('image/jpeg','image/png')
    and f.size_bytes between 1 and 10485760 and f.checksum ~ '^[0-9a-f]{64}$'
    and f.storage_path=concat_ws('/',b.project_id,f.uploaded_by,'design','project_task',s.task_id,f.checksum)
 where b.project_id=p_project and b.source_kind=p_kind and b.source_id=p_card and b.ready
   and b.version_id=b.approved_version and b.copy_approved_version=b.version_id and b.approved_by is not null
   and (case when (b.detail->>'needs_design')::boolean then f.id is not null else b.approved_design_version is null end)
$$;
revoke all on function private.team_package(uuid,text,uuid) from public,anon,authenticated,anka_design_only,service_role;

-- Prevent legacy editing/dispatch from replacing an approved team package or
-- claiming that Facebook has published it based on a manually supplied URL.
create function private.guard_team_destination() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state='sending' then
   if new.record_kind='project_task' then
     perform from public.tasks where project_id=new.project_id and id=new.record_id for update;
   else
     perform from public.work_items where project_id=new.project_id and id=new.record_id for update;
   end if;
   if not exists(select from private.marketing_delivery_slot(new.organization_id,new.project_id,new.record_kind,new.record_id) s
       where s.can_publish and s.day=(new.due_at at time zone s.zone)::date) then
     raise exception 'Calendar changed before provider submission.' using errcode='40001';
   end if;
 end if;
 if new.team_copy is null then
   if new.facebook_page_id is not null and new.state in ('planned','sending') and exists(
      select from private.project_work_briefs b where b.project_id=new.project_id
      and b.source_kind=new.record_kind and b.source_id=new.record_id)
      and (tg_op='INSERT' or old.state='planned') then
     raise exception 'Use the team workspace for approved activity delivery.' using errcode='22023';
   end if;
 elsif tg_op='UPDATE' and (
   (new.state='planned' and old.state='planned' and new.team_authorization=old.team_authorization)
   or (new.state='sending' and new.team_dispatcher is null)
   or (new.state='delivered' and (old.state not in ('scheduled','submitted') or auth.role() is distinct from 'service_role'))) then
   raise exception 'Use team delivery and verify the provider receipt.' using errcode='22023';
 end if;
 if new.state='planned' then new.team_dispatcher:=null; end if;
 return new;
end;$$;
revoke all on function private.guard_team_destination() from public;
create trigger guard_team_destination before insert or update on private.marketing_destination_deliveries
 for each row execute function private.guard_team_destination();

-- Serialize with the same source row locked at reservation time. Unknown outcomes
-- need reconciliation just as much as acknowledged provider schedules.
create function private.guard_provider_calendar() returns trigger language plpgsql security definer set search_path='' as $$
declare kind text:=case when tg_table_name='tasks' then 'project_task' else 'engagement_work_item' end;
begin
 if tg_op='UPDATE' and new.due_date is not distinct from old.due_date
   and new.project_id is not distinct from old.project_id
   and new.status::text not in ('archived','cancelled')
   and coalesce(to_jsonb(new)->>'archived_at',to_jsonb(new)->>'deleted_at') is null then return new; end if;
 if exists(select from private.marketing_destination_deliveries d
    where d.project_id=old.project_id and d.record_kind=kind and d.record_id=old.id
      and d.state in ('sending','unknown','scheduled','submitted')) then
   raise exception 'Reconcile the provider delivery before changing this calendar entry.' using errcode='22023';
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end;$$;
revoke all on function private.guard_provider_calendar() from public;
create trigger guard_task_provider_calendar before delete or update of due_date,archived_at,status,project_id on public.tasks
 for each row execute function private.guard_provider_calendar();
create trigger guard_item_provider_calendar before delete or update of due_date,deleted_at,status,project_id on public.work_items
 for each row execute function private.guard_provider_calendar();

-- The manager signs off on destination, time, exact versions and optional
-- delegation together. A marketer cannot alter any one of those decisions.
create function public.team_marketing_delivery(p_project uuid,p_kind text,p_card uuid,
  p_action text default 'read',p_input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); org uuid; engagement uuid; manager boolean; channel text;
 pkg jsonb; slot record; ac private.marketing_facebook_publish_accounts;
 d private.marketing_destination_deliveries; requested timestamp;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.role() not in ('anka_design_only','authenticated')
    or p_kind not in ('project_task','engagement_work_item') then raise insufficient_privilege; end if;
 select a.organization_id,a.engagement_id,a.channel into org,engagement,channel from private.marketing_activity_details a
 join public.projects p on p.id=a.project_id and p.organization_id=a.organization_id and p.archived_at is null
 where a.project_id=p_project and a.record_kind=p_kind and a.record_id=p_card;
 if not found then raise insufficient_privilege;end if;
 manager:=coalesce(private.team_manager_allowed(org,p_project,actor),false);
 if not manager and not (auth.role()='anka_design_only' and private.team_marketer(org,p_project,actor)) then
   raise insufficient_privilege;
 end if;
 if p_action in ('authorize','begin') then
   if p_kind='project_task' then
     perform from public.tasks where id=p_card and project_id=p_project for update;
   else
     perform from public.work_items where id=p_card and project_id=p_project for update;
   end if;
   perform from private.project_work_briefs where project_id=p_project and source_kind=p_kind and source_id=p_card for share;
 end if;
 select * into strict slot from private.marketing_delivery_slot(org,p_project,p_kind,p_card);
 select * into ac from private.marketing_facebook_publish_accounts where organization_id=org and project_id=p_project;
 pkg:=private.team_package(p_project,p_kind,p_card);
 select * into d from private.marketing_destination_deliveries
   where project_id=p_project and organization_id=org and record_kind=p_kind and record_id=p_card and team_copy is not null
   for update;
 if p_action='read' then
   return jsonb_build_object('org',org,'manager',manager,'package',pkg,'day',slot.day,'zone',slot.zone,
     'channel',channel,'can_publish',slot.can_publish and channel='social','page_id',ac.page_id,'page_name',ac.page_name,
     'delivery',case when d.id is not null then jsonb_build_object(
       'id',d.id,'revision',d.revision,'destination',d.destination,'state',d.state,'due_at',d.due_at,'timezone',d.timezone,
       'result_url',d.result_url,'page_id',d.facebook_page_id,'delegated',d.team_delegated,
       'copy',d.team_copy,'design',d.team_design) end);
 end if;
 if p_action not in ('authorize','begin') or p_action is null or pkg is null or slot.day is null or
    channel is distinct from 'social' or slot.can_publish is not true or ac.page_id is null then raise exception 'Review the approved package, project service, calendar and connected Page.';end if;
 if p_action='authorize' then
   if not manager then raise insufficient_privilege;end if;
   if char_length(pkg->>'caption')>12000 then
     raise exception 'Reduce the copy to 12,000 characters before approving delivery.';
   end if;
   if p_input->>'copy' is distinct from pkg->>'copy' or p_input->>'design' is distinct from pkg->>'design'
      or p_input->>'page_id' is distinct from ac.page_id or p_input->>'zone' is distinct from slot.zone
      or p_input->>'day' is distinct from slot.day::text or p_input->>'request' is null
      or coalesce(p_input->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or jsonb_typeof(p_input->'delegated') is distinct from 'boolean' then
     raise exception 'Review the current version, time and Page before approval.' using errcode='40001';
   end if;
   requested:=slot.day+(p_input->>'time')::time;
   if d.team_authorization=(p_input->>'request')::uuid then
     if (d.approved_by,d.team_copy,d.team_design,d.facebook_page_id,d.due_at,d.team_delegated) is distinct from
        (actor,(pkg->>'copy')::uuid,(pkg->>'design')::uuid,ac.page_id,requested at time zone slot.zone,(p_input->>'delegated')::boolean) then
       raise exception 'Conflicting authorization request.';
     end if;
     return jsonb_build_object('id',d.id,'revision',d.revision);
   end if;
   if (requested at time zone slot.zone) at time zone slot.zone is distinct from requested
       or requested at time zone slot.zone not between now()+interval '10 minutes' and now()+interval '75 days' then
     raise exception 'Choose a valid local time between 10 minutes and 75 days ahead.';
   end if;
   if coalesce(d.revision,0) is distinct from (p_input->>'revision')::integer or d.state<>'planned' then
     raise exception 'Reopen the current delivery.' using errcode='40001';
   end if;
   insert into private.marketing_destination_deliveries(id,organization_id,project_id,engagement_id,record_kind,record_id,
     destination,mode,caption,facebook_page_id,due_at,timezone,approved_by,team_copy,team_design,team_delegated,team_authorization)
   values(coalesce(d.id,gen_random_uuid()),org,p_project,engagement,p_kind,p_card,'Facebook · '||left(ac.page_name,160),
     'automatic',pkg->>'caption',ac.page_id,requested at time zone slot.zone,slot.zone,actor,(pkg->>'copy')::uuid,
     (pkg->>'design')::uuid,(p_input->>'delegated')::boolean,(p_input->>'request')::uuid)
   on conflict(id) do update set destination=excluded.destination,caption=excluded.caption,
     facebook_page_id=excluded.facebook_page_id,due_at=excluded.due_at,timezone=excluded.timezone,
     approved_by=excluded.approved_by,team_copy=excluded.team_copy,team_design=excluded.team_design,
     team_delegated=excluded.team_delegated,team_authorization=excluded.team_authorization,
     revision=marketing_destination_deliveries.revision+1,updated_at=now()
   returning * into d;
   return jsonb_build_object('id',d.id,'revision',d.revision);
 end if;
 if d.id is null or d.id::text is distinct from p_input->>'id' or (not manager and not d.team_delegated)
   then raise insufficient_privilege;end if;
 if d.state<>'planned' then return jsonb_build_object('state',d.state);end if;
 if d.revision is distinct from (p_input->>'revision')::integer or d.team_copy::text is distinct from pkg->>'copy'
    or d.team_design::text is distinct from pkg->>'design' or d.caption is distinct from pkg->>'caption'
    or d.facebook_page_id<>ac.page_id or d.timezone<>slot.zone or slot.day<>(d.due_at at time zone slot.zone)::date
    or d.due_at not between now()+interval '10 minutes' and now()+interval '75 days' then
   raise exception 'The approved package or schedule changed. Ask for a new approval.' using errcode='40001';
 end if;
 update private.marketing_destination_deliveries set team_dispatcher=actor,state='sending',attempt_id=gen_random_uuid(),
    revision=revision+1,updated_at=now() where id=d.id returning * into d;
 return jsonb_build_object('state','reserved','claim',d.attempt_id);
end;$$;

-- Only the Edge Function can obtain the credential and checksum. Recheck
-- assignments and approval after reserving, including revocation of the approver.
create function public.team_facebook_context(p_org uuid,p_project uuid,p_kind text,p_card uuid,p_id uuid,p_actor uuid,p_claim uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d private.marketing_destination_deliveries; ac private.marketing_facebook_publish_accounts; pkg jsonb; manager boolean;
begin
 select * into strict d from private.marketing_destination_deliveries
 where id=p_id and organization_id=p_org and project_id=p_project and record_kind=p_kind and record_id=p_card and team_copy is not null;
 manager:=coalesce(private.team_manager_allowed(p_org,p_project,p_actor),false);
 if not manager and not (d.team_delegated and private.team_marketer(p_org,p_project,p_actor)) then raise insufficient_privilege;end if;
 select * into strict ac from private.marketing_facebook_publish_accounts
   where organization_id=p_org and project_id=p_project and page_id=d.facebook_page_id;
 if p_claim is null and d.state in ('scheduled','submitted') then
   return jsonb_build_object('remote_id',d.remote_id,'page_id',ac.page_id,'ciphertext',ac.ciphertext,'iv',ac.iv);
 end if;
 pkg:=private.team_package(p_project,p_kind,p_card);
 if p_claim is null or d.attempt_id is distinct from p_claim or d.team_dispatcher is distinct from p_actor or d.state<>'sending'
   or private.team_manager_allowed(p_org,p_project,d.approved_by) is not true
   or pkg->>'copy' is distinct from d.team_copy::text or pkg->>'design' is distinct from d.team_design::text
   or not exists(select from private.marketing_activity_details a where a.project_id=d.project_id
       and a.organization_id=d.organization_id and a.engagement_id=d.engagement_id
       and a.record_kind=d.record_kind and a.record_id=d.record_id and a.channel='social')
   or pkg->>'caption' is distinct from d.caption or not exists(
      select from private.marketing_delivery_slot(p_org,p_project,p_kind,p_card) s
      where s.can_publish and s.zone=d.timezone and s.day=(d.due_at at time zone s.zone)::date)
   then raise insufficient_privilege; end if;
 return jsonb_build_object('caption',d.caption,'due_at',d.due_at,'mode',d.mode,'page_id',ac.page_id,
    'ciphertext',ac.ciphertext,'iv',ac.iv,'image',pkg->'file');
end;$$;
revoke all on function public.team_marketing_delivery(uuid,text,uuid,text,jsonb),
  public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid) from public,anon,authenticated,anka_design_only,service_role;
grant execute on function public.team_marketing_delivery(uuid,text,uuid,text,jsonb) to authenticated,anka_design_only;
grant execute on function public.team_facebook_context(uuid,uuid,text,uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;

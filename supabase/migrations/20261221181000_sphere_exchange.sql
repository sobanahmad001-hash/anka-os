-- Separate opt-in for operational context, invalidated by changing the original grant.
set local lock_timeout='5s';
create table private.sphere_exchange_grants (
 actor uuid not null, client_id uuid not null, project_id uuid not null references public.projects(id) on delete cascade,
 source_updated timestamptz not null, expires timestamptz not null, primary key(actor,client_id)
);
alter table private.sphere_exchange_grants enable row level security;
revoke all on private.sphere_exchange_grants from public,anon,authenticated,service_role,hybrid_mcp,anka_design_only;

create function public.sphere_exchange_access(p_client uuid,p_project uuid,p_enable boolean default null)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare g private.hybrid_oauth_grants; until_at timestamptz;
begin
 if auth.role() is distinct from 'authenticated' or auth.uid() is null or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select * into g from private.hybrid_oauth_grants where user_id=auth.uid() and client_id=p_client and project_id=p_project and revoked_at is null for update;
 if not found then raise insufficient_privilege;end if;
 if p_enable is false then delete from private.sphere_exchange_grants where actor=auth.uid() and client_id=p_client;return null;end if;
 if not exists(select from public.organization_memberships m where m.user_id=auth.uid() and m.organization_id=g.organization_id and m.role='system_owner' and m.status='active' and m.member_kind='team')
 then raise insufficient_privilege;end if;
 if p_enable is true then
   insert into private.sphere_exchange_grants values(auth.uid(),p_client,p_project,g.updated_at,now()+interval '30 days')
    on conflict(actor,client_id) do update set project_id=excluded.project_id,source_updated=excluded.source_updated,expires=excluded.expires;
 end if;
 select expires into until_at from private.sphere_exchange_grants where actor=auth.uid() and client_id=p_client and project_id=p_project and source_updated=g.updated_at and expires>now();
 return until_at;
end;$$;
revoke all on function public.sphere_exchange_access(uuid,uuid,boolean) from public,anon,service_role,hybrid_mcp,anka_design_only;
grant execute on function public.sphere_exchange_access(uuid,uuid,boolean) to authenticated;

create function public.sphere_work_snapshot(p_org uuid,p_project uuid,p_offset int default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare entries jsonb; strategies jsonb;
begin
 perform private.require_hybrid_oauth_grant(p_org,p_project,false);
 if p_offset is null or p_offset<0 or p_offset>100000 then raise invalid_parameter_value;end if;
 perform 1 from private.sphere_exchange_grants x join private.hybrid_oauth_grants g on g.user_id=x.actor and g.client_id=x.client_id
 join public.organization_memberships m on m.user_id=x.actor and m.organization_id=g.organization_id
 where x.actor=auth.uid() and x.client_id::text=auth.jwt()->>'client_id' and g.organization_id=p_org and g.project_id=p_project
 and x.project_id=p_project and g.updated_at=x.source_updated and x.expires>now() and g.revoked_at is null
 and m.status='active' and m.member_kind='team' and m.role='system_owner' for share of x,m;
 if not found then raise insufficient_privilege;end if;
 with work as (
   select 'project_task' as kind,id,title,status::text,due_date as due,assigned_to as assigned from public.tasks
   where project_id=p_project and organization_id=p_org and archived_at is null
   union all
   select 'engagement_work_item',id,title,status::text,due_date,assignee_id from public.work_items
   where project_id=p_project and organization_id=p_org and deleted_at is null
 ), batch as (
   select w.kind,w.id,left(w.title,240) as title,w.status,coalesce(t.due,w.due) as due,
     coalesce(t.assignee,w.assigned) is not null as writer_assigned,d.channel,w.due as original_date,
     b.ready is true and b.approved_version is distinct from b.version_id as copy_review_pending
   from work w left join private.team_work_plan t on t.project_id=p_project and t.source_kind=w.kind and t.source_id=w.id
   left join private.marketing_activity_details d on d.project_id=p_project and d.organization_id=p_org and d.record_kind=w.kind and d.record_id=w.id
   left join private.project_work_briefs b on b.project_id=p_project and b.source_kind=w.kind and b.source_id=w.id
   order by w.kind,w.id limit 51 offset p_offset
 ) select coalesce(jsonb_agg(to_jsonb(batch) order by kind,id),'[]') into entries from batch;
 select coalesce(jsonb_agg(to_jsonb(v) order by v.channel),'[]') into strategies from (
   select distinct on(channel) channel,revision,body,recorded_at from private.sphere_channel_revisions
   where project_id=p_project and action='approve' order by channel,revision desc
 ) v;
 return jsonb_build_object('project_id',p_project,'organization_id',p_org,'observed_at',now(),'private_chat_included',false,
  'scope','Task and Work item fields only. Stage ownership and design review may differ. Results are manual strategy observations.',
  'latest_revisions',(select jsonb_object_agg(channel,revision) from (select channel,max(revision) as revision from private.sphere_channel_revisions where project_id=p_project group by channel) v),
  'entries',entries-50,'next_offset',case when jsonb_array_length(entries)>50 then p_offset+50 end,'approved_strategies',strategies);
end;$$;
revoke all on function public.sphere_work_snapshot(uuid,uuid,int) from public,anon,authenticated,service_role,anka_design_only;
grant execute on function public.sphere_work_snapshot(uuid,uuid,int) to hybrid_mcp;
-- A proposed plan is a review request only. No manager transition, publication or task creation.
create function public.sphere_propose_channel(p_org uuid,p_project uuid,p_channel text,p_revision integer,p_request uuid,p_body jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior private.sphere_channel_revisions; fp text;
begin
 perform private.require_hybrid_oauth_grant(p_org,p_project,true);
 perform public.sphere_work_snapshot(p_org,p_project,0);
 if p_request is null or p_revision is null or p_channel is null or p_channel not in ('overall','website','seo','content','social','email','paid','reporting')
  or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>24000 or
  p_body-array['objective','activities','indicator','lead','review','result','evidence','cadence']::text[]<>'{}'
  or exists(select from jsonb_each(p_body) where jsonb_typeof(value)<>'string')
  or exists(select from unnest(array['objective','activities','indicator','lead']) k where coalesce(btrim(p_body->>k),'')='') then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text||p_channel,716));
 fp:=encode(sha256(convert_to(jsonb_build_array('connector',auth.uid(),p_project,p_channel,p_revision,p_body)::text,'UTF8')),'hex');
 select * into prior from private.sphere_channel_revisions where request_id=p_request;
 if found then
  if fp<>prior.fingerprint then raise invalid_parameter_value;end if;
 else
  if coalesce((select max(revision) from private.sphere_channel_revisions where project_id=p_project and channel=p_channel),0)<>p_revision then raise serialization_failure;end if;
  insert into private.sphere_channel_revisions(project_id,channel,revision,request_id,actor,action,body,fingerprint)
  values(p_project,p_channel,p_revision+1,p_request,auth.uid(),'propose',p_body,fp);
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'request_id',p_request,'revision',p_revision+1,'status','proposed');
end;$$;
revoke all on function public.sphere_propose_channel(uuid,uuid,text,integer,uuid,jsonb) from public,anon,authenticated,service_role,anka_design_only;
grant execute on function public.sphere_propose_channel(uuid,uuid,text,integer,uuid,jsonb) to hybrid_mcp;

do $$declare f text:=pg_get_functiondef('public.hybrid_oauth_api_guard()'::regprocedure);
 anchor text:='''/rpc/hybrid_mcp_context''';
begin
 if cardinality(string_to_array(f,anchor))<>2 then raise exception 'Unexpected OAuth route guard';end if;
 execute replace(f,anchor,anchor||',''/rpc/sphere_work_snapshot'',''/rpc/sphere_propose_channel''');
end;$$;
notify pgrst,'reload schema';

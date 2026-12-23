-- One website development allowance across every project and page in the organization.
-- All amounts are in micro-USD. Tickets are issued inside the signed draft transaction.
create table private.sphere_build_ai (
 id uuid primary key default gen_random_uuid(), token uuid not null default gen_random_uuid(),
 organization_id uuid not null, project_id uuid not null, page_id uuid not null,
 version_id uuid not null, attempt integer not null, unique(version_id,attempt),
 state text not null default 'queued', created_at timestamptz not null default clock_timestamp(),
 period date, maximum bigint, charged bigint, pricing jsonb, usage jsonb,
 response_id text unique, proposal text, connection_id uuid,
 check(maximum between 1 and 10000000 and charged between 0 and maximum)
);
alter table private.sphere_build_ai enable row level security;
revoke all on private.sphere_build_ai from public,anon,authenticated,service_role;
create index sphere_build_allowance_month on private.sphere_build_ai(organization_id,period);
create function private.sphere_web_month() returns date language sql volatile set search_path='' as $$
 select date_trunc('month',clock_timestamp() at time zone 'Asia/Karachi')::date
$$;
create function private.sphere_web_used(o uuid,m date) returns bigint language sql volatile set search_path='' as $$
 select coalesce(sum(coalesce(charged,maximum)),0)::bigint from private.sphere_build_ai
 where organization_id=o and period=m
$$;
revoke all on function private.sphere_web_month(),private.sphere_web_used(uuid,date) from public,anon,authenticated,service_role;

create function private.queue_sphere_web_review() returns trigger language plpgsql security definer set search_path='' as $$
declare item private.sphere_build_ai; ref text; o uuid;
begin
 if new.stage not in ('issues','review','engineering') or new.brief->>'ai' is distinct from 'true'
    or new.owner_id is distinct from auth.uid() or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null then return new;end if;
 select organization_id into strict o from public.projects where id=new.project_id and owner_id=auth.uid() and archived_at is null;
 insert into private.sphere_build_ai(organization_id,project_id,page_id,version_id,attempt)
  values(o,new.project_id,new.page_id,new.version_id,new.attempts) on conflict do nothing returning * into item;
 if not found then return new;end if;
 begin
  select substring(command from '([a-z0-9]{20})') into strict ref from cron.job where jobname='sphere-preparation-check' and active;
  if ref is null then raise exception 'No approved worker';end if;
  perform net.http_post(url:='https://'||ref||'.supabase.co/functions/v1/sphere-build-review',
    body:=jsonb_build_object('job',item.id,'token',item.token),timeout_milliseconds:=115000);
 exception when others then
   update private.sphere_build_ai set state='unavailable' where id=item.id;
 end;
 return new;
end;$$;
revoke all on function private.queue_sphere_web_review() from public,anon,authenticated,service_role;
create trigger sphere_web_review after update of stage on private.sphere_private_builds
 for each row execute function private.queue_sphere_web_review();

create function public.sphere_build_ai_worker(p_job uuid,p_token uuid,p_action text,p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 item private.sphere_build_ai; b private.sphere_private_builds; m date; ceiling bigint; cost bigint; route record;
 source jsonb; packet jsonb; ctx jsonb; layers jsonb;
begin
 if auth.role() is distinct from 'service_role' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 select * into item from private.sphere_build_ai where id=p_job and token=p_token for update;
 if not found then raise insufficient_privilege;end if;
 if p_action in ('open','reserve') then
  if item.state<>(case when p_action='open' then 'queued' else 'opened' end)
     or item.created_at<clock_timestamp()-interval '3 minutes' then return '{"status":"closed"}';end if;
  select * into strict b from private.sphere_private_builds where version_id=item.version_id;
  select c.secret_name,c.id into route from public.context_chat_organization_models r
   join public.integration_connections c on c.id=r.connector_connection_id and c.organization_id=r.organization_id
   join public.organizations o on o.id=r.organization_id and o.status='active'
   join private.sphere_prep_checks k on k.model_id=r.id and k.connection_id=c.id and k.model=r.model_id
   where r.organization_id=item.organization_id and r.revoked_at is null and r.model_id='gpt-6.1-sol'
   and c.status='verified' and c.provider='openai' and c.archived_at is null and c.last_check_status='passed'
   and k.state='configured' and k.checked>clock_timestamp()-interval '2 hours'
   and (p_action='open' or item.connection_id=c.id) order by k.checked desc limit 1;
  if not found then
   update private.sphere_build_ai set state='unavailable' where id=item.id;return '{"status":"closed"}';end if;
  ctx:=private.sphere_page_context(item.project_id,item.page_id);
  select v.evidence into source from private.project_shared_chat_messages v
   where v.id=b.version_id and v.project_id=b.project_id and v.organization_id=item.organization_id;
  if b.attempts<>item.attempt or b.brief->>'ai' is distinct from 'true'
    or b.stage not in ('engineering','issues','review')
    or ctx->>'approved' is distinct from 'true' or ctx->>'hold' is distinct from 'false' or ctx->>'client' is distinct from 'false'
    or ctx->>'copy' is distinct from b.inputs->>'copy' or ctx->>'design' is distinct from b.inputs->>'design'
    or ctx->>'seo' is distinct from b.inputs->>'seo' or ctx->>'seo_matches' is distinct from 'true'
    or source->>'checksum' is distinct from b.inputs->>'checksum'
    or b.version_id is distinct from (select h.id from private.website_figma_history h where h.project_id=b.project_id
      and h.page_id=b.page_id::text and h.evidence->>'action'='website_figma_build' order by h.created_at desc,h.id desc limit 1)
    or private.delivery_manager(item.organization_id,b.project_id,b.owner_id) is not true
    or not exists(select from public.projects p where p.id=b.project_id and p.organization_id=item.organization_id
                   and p.archived_at is null and p.owner_id=b.owner_id)
    or not exists(select from private.project_shared_chat_messages a where a.id=b.approval_id and a.author_id=b.owner_id
      and a.project_id=item.project_id and a.evidence->>'version_id'=b.version_id::text and a.created_at>now()-interval '24 hours')
    then update private.sphere_build_ai set state='stale' where id=item.id;return '{"status":"closed"}';end if;
  if p_action='open' then
   select jsonb_agg(jsonb_build_object('node',x->>'id','kind',x->>'kind','name',left(x->>'name',64))) into layers
    from (select j as x from jsonb_path_query(source#>'{build,frames}','strict $.** ? (@.type() == "object" && exists(@.id))', '{}',true) j limit 80) z;
   packet:=jsonb_build_object('desktop',b.inputs->'desktop','mobile',b.inputs->'mobile','seo_title',b.inputs#>'{fields,title}',
    'description',b.inputs#>'{fields,description}','canonical',b.inputs#>'{fields,canonical}','intent',b.brief->'intent',
    'links',b.brief->'links','motion',b.brief->'motion','reference',b.brief->'reference','layers',layers,'layout',b.report);
   update private.sphere_build_ai set state='opened',connection_id=route.id where id=item.id;
   return jsonb_build_object('status','ready','key_name',route.secret_name,'prompt',packet::text,'model','gpt-6.1-sol');
  end if;
  ceiling:=(p_input->>'maximum')::bigint;
  if ceiling is null or ceiling not between 1 and 10000000 or p_input#>>'{price,model_id}' is distinct from 'gpt-6.1-sol'
    then raise exception 'Consistent price required';end if;
  perform pg_advisory_xact_lock(hashtextextended(item.organization_id::text,192405));
  m:=private.sphere_web_month();
  if private.sphere_web_used(item.organization_id,m)+ceiling>10000000 then
    update private.sphere_build_ai set state='budget' where id=item.id;
    return '{"status":"budget"}';end if;
  update private.sphere_build_ai set state='reserved',period=m,maximum=ceiling,pricing=p_input->'price' where id=item.id;
  return '{"status":"reserved"}';
 elsif p_action='settle' and item.state='reserved' then
  cost:=(p_input->>'cost')::bigint;
  if cost is null or cost not between 0 and item.maximum or nullif(p_input->>'id','') is null
    or coalesce(length(p_input->>'text'),0) not between 1 and 24000 then raise exception 'Invalid receipt';end if;
  update private.sphere_build_ai set state='ready',charged=cost,usage=p_input->'usage',
    response_id=p_input->>'id',proposal=p_input->>'text' where id=item.id;
 elsif p_action='unknown' and item.state='reserved' then
  update private.sphere_build_ai set state='unknown' where id=item.id;
 elsif p_action='reject' and item.state='opened' then
  update private.sphere_build_ai set state='unavailable' where id=item.id;
 else raise exception 'Invalid review step';end if;
 return '{"status":"closed"}';
end;$$;
revoke all on function public.sphere_build_ai_worker(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sphere_build_ai_worker(uuid,uuid,text,jsonb) to service_role;

create function public.sphere_build_allowance(p_project uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid; a uuid:=auth.uid(); m date:=private.sphere_web_month(); reviews jsonb;
begin
 select organization_id into strict o from public.projects where id=p_project and archived_at is null;
 if a is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.delivery_manager(o,p_project,a) is not true then raise insufficient_privilege;end if;
 select jsonb_object_agg(t.version_id,jsonb_build_object('status',case when t.state in ('queued','opened','reserved')
   and t.created_at<clock_timestamp()-interval '5 minutes' then 'check' else t.state end,'proposal',t.proposal,'cost',t.charged)) into reviews
 from (select distinct on (version_id) * from private.sphere_build_ai where project_id=p_project and organization_id=o
   order by version_id,attempt desc) t;
 return jsonb_build_object('limit',10000000,'used',private.sphere_web_used(o,m),'month',m,'reviews',coalesce(reviews,'{}'));
end;$$;
revoke all on function public.sphere_build_allowance(uuid) from public,anon;
grant execute on function public.sphere_build_allowance(uuid) to authenticated;

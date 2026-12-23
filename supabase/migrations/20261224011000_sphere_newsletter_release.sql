-- Keep existing plain releases compatible. Authorize only the exact layout saved with a campaign.
alter table private.sphere_email_links add column layout_revision int not null default 0;
alter table private.sphere_reach_heartbeat add column newsletter boolean not null default false;

CREATE OR REPLACE FUNCTION public.sphere_email(p_project uuid, p_kind text, p_source uuid, p_action text DEFAULT 'read'::text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   if p_action in ('save','approve','schedule') then
     if coalesce(mode,'plain') is distinct from coalesce(last_layout.format,'plain')
       or (last_layout.format='html' and (last_layout.version is null
         or last_layout.version is distinct from (result->>'version')::uuid
         or last_layout.revision is distinct from (p_input->>'layout_revision')::int))
       or (p_input?'layout_revision' and (p_input->>'layout_revision')::int is distinct from coalesce(last_layout.revision,0)) then
       raise exception 'Check the latest layout and approved copy before continuing.';
     end if;
     if p_action<>'save' and coalesce((result#>>'{link,layout_revision}')::int,0)<>coalesce(last_layout.revision,0) then
       raise exception 'Layout changed. Save a new campaign draft before approval.';
     end if;
     if p_action='schedule' and mode='html' and not exists (
       select from private.sphere_reach_heartbeat where org_id=org and branded and newsletter and last_seen>now()-interval '5 minutes'
     ) then raise exception 'Connect the HTML delivery worker before scheduling.';end if;
   end if;
   result:=private.sphere_email(p_project,p_kind,p_source,p_action,p_input);
   if p_action='save' then
     update private.sphere_email_links set layout_revision=coalesce(last_layout.revision,0)
       where project_id=p_project and kind=p_kind and source=p_source and campaign=(result#>>'{campaign,id}')::uuid;
     if not found then raise exception 'Campaign association changed.';end if;
     return public.sphere_email(p_project,p_kind,p_source);
   end if;
   return result;
 end if;
 return result||jsonb_build_object('project_name',project_label,'html_supported',true,
   'html_worker',(select last_seen from private.sphere_reach_heartbeat where org_id=org and branded and newsletter),'layout',case when last_layout.revision is not null then
   jsonb_build_object('format',last_layout.format,'revision',last_layout.revision,'design',last_layout.design,
     'version',last_layout.version,'recorded_at',last_layout.recorded_at) end);
end $function$
;

CREATE OR REPLACE FUNCTION public.sales_reach_worker(org uuid, op text, tick timestamp with time zone, input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare layout_row private.sphere_newsletter_revisions; link private.sphere_email_links; c sales_private.reach_campaigns; addresses text[]; used_daily int; used_monthly int; unique_monthly int;
  today date=(tick at time zone 'America/Chicago')::date; token uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(org::text||':reach',0));
  if op='claim' then
    insert into private.sphere_reach_heartbeat values(org,clock_timestamp(),coalesce(input->>'protocol'='team-v1',false),coalesce(input->>'newsletter'='v1',false))
      on conflict(org_id) do update set last_seen=excluded.last_seen,branded=excluded.branded,newsletter=excluded.newsletter;
    update sales_private.reach_campaigns set state='blocked',reason='Preparation interrupted. Review before retrying.'
      where org_id=org and state='preparing' and started_at<tick-interval '15 minutes';
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state='scheduled' and z.due_at<=tick
      order by z.due_at,z.id limit 1 for update;
    if not found then return '{}'; end if;
    token=gen_random_uuid();
    update sales_private.reach_campaigns set state='preparing',attempt=token,started_at=tick,updated_at=tick where id=c.id;
  elsif op='reconcile' then
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.state in ('sending','unknown') and z.provider_id is not null
      and z.started_at<=tick-interval '2 minutes' order by z.updated_at,z.id limit 1;
    if not found then return '{}';end if;
    update sales_private.reach_campaigns set updated_at=tick where id=c.id;
    return jsonb_build_object('id',c.id,'attempt',c.attempt,'provider_id',c.provider_id);
  else
    token=(input->>'attempt')::uuid;
    select * into c from sales_private.reach_campaigns z where z.org_id=org and z.id=(input->>'id')::uuid and z.attempt=token for update;
    if not found then return '{"state":"inactive"}';end if;
  end if;
  if op='settle' and c.state in ('sending','unknown') then
    if coalesce(input->>'state','') not in ('accepted','unknown') then raise exception 'Unsupported receipt';end if;
    update sales_private.reach_dispatches set state=input->>'state' where attempt=token;
    update sales_private.reach_campaigns set state=input->>'state',updated_at=tick where id=c.id;
    return jsonb_build_object('state',input->>'state');
  end if;
  if op not in ('claim','dispatch','block') or (op<>'claim' and c.state<>'preparing') then return '{"state":"inactive"}'; end if;
  select * into link from private.sphere_email_links where campaign=c.id;
  if found and op in ('claim','dispatch') and
     (input->>'protocol' is distinct from 'team-v1' or private.sphere_email_current(c,link) is not true
      or (op='dispatch' and input->>'brand' is distinct from link.brand)) then
    update sales_private.reach_campaigns set state='blocked',reason='Review the team worker, release grant, schedule and exact approved version.' where id=c.id;
    return '{"state":"blocked"}';
  end if;
  if link.campaign is not null and op in ('claim','dispatch') then
    select * into layout_row from private.sphere_newsletter_revisions r
     where r.project_id=link.project_id and r.kind=link.kind and r.source=link.source order by revision desc limit 1;
    if link.layout_revision<>coalesce(layout_row.revision,0)
      or (layout_row.format='html' and (layout_row.version is distinct from link.version_id
         or input->>'newsletter' is distinct from 'v1'
         or (op='dispatch' and input->>'layout_revision' is distinct from link.layout_revision::text))) then
      update sales_private.reach_campaigns set state='blocked',reason='Check the approved layout and HTML delivery worker.' where id=c.id;
      return '{"state":"blocked"}';
    end if;
  end if;
  addresses=sales_private.reach_eligible(org,c.audience);
  if op='block' or c.approved_revision is distinct from c.revision or extract(isodow from today)>5 or cardinality(addresses)<>cardinality(c.audience) then
    update sales_private.reach_campaigns set state='blocked',reason=case when op='block' then 'Provider preparation or audience verification failed.'
      else 'Schedule, approval or consent changed. Review before sending.' end,updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  if op='claim' then return jsonb_build_object('id',c.id,'attempt',token,'brand',link.brand,'title',c.title,'subject',c.subject,'body',c.body,'sender',c.sender,'addresses',addresses,'revision',c.revision,
    'layout_revision',link.layout_revision,'newsletter',case when layout_row.format='html' then layout_row.design end); end if;
  select coalesce(sum(cardinality(d.addresses)) filter(where (d.instant at time zone 'America/Chicago')::date=today),0),
         coalesce(sum(cardinality(d.addresses)),0) into used_daily,used_monthly from sales_private.reach_dispatches d where d.org_id=org
         and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp);
  select count(distinct email) into unique_monthly from (select unnest(addresses) email union all select unnest(d.addresses)
    from sales_private.reach_dispatches d where d.org_id=org and date_trunc('month',d.instant at time zone 'America/Chicago')=date_trunc('month',today::timestamp)) recipients;
  if used_daily+cardinality(addresses)>500 or used_monthly+cardinality(addresses)>3500 or unique_monthly>500
    or input->'addresses' is distinct from to_jsonb(addresses) or nullif(input->>'provider_id','') is null then
    update sales_private.reach_campaigns set state='blocked',reason='Sending limit or approved audience mismatch.',updated_at=tick where id=c.id;
    return '{"state":"blocked"}';
  end if;
  insert into sales_private.reach_dispatches values(token,c.id,org,c.revision,addresses,tick,input->>'provider_id','sending');
  update sales_private.reach_campaigns set state='sending',provider_id=input->>'provider_id',started_at=tick,updated_at=tick where id=c.id;
  return '{"state":"sending"}';
end $function$
;

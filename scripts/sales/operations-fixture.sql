-- Standalone schema contract in the disposable PostgreSQL CI service only.
begin;
create role authenticated;
create schema auth;
create schema sales_private;
create table auth.users(id uuid,email text,last_sign_in_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create table public.notifications(id uuid default gen_random_uuid(), user_id uuid, type text, title text, body text, link text, read boolean, created_at timestamp with time zone, organization_id uuid, project_id uuid, entity_type text, entity_id uuid, action_url text, read_at timestamp with time zone, metadata jsonb, archived_at timestamp with time zone);
create table public.organization_memberships(id uuid default gen_random_uuid(), organization_id uuid, user_id uuid, member_kind text, role text, department_id text, status text, capabilities jsonb, created_at timestamp with time zone, updated_at timestamp with time zone);
create table public.profiles(id uuid default gen_random_uuid(), full_name text, department text, role text, avatar_url text, created_at timestamp with time zone, updated_at timestamp with time zone, role_enum text, department_access text[], permissions jsonb);
create table public.sales_access(organization_id uuid, user_id uuid, access_level text);
create table public.sales_activities(id uuid default gen_random_uuid(), record_id uuid, author_id uuid, kind text, occurred_at timestamp with time zone, summary text, details jsonb);
create table public.sales_activity_links(activity_id uuid, record_id uuid);
create table public.sales_call_recordings(activity_id uuid, media_url text, analysis jsonb);
create table public.sales_callhippo_receipts(organization_id uuid, call_sid text, received_at timestamp with time zone, activity_id uuid, outcome text, processing_version smallint, pending_event jsonb);
create table public.sales_handoffs(deal_id uuid, client_id uuid, project_id uuid, brief text, created_at timestamp with time zone, created_by uuid);
create table public.sales_records(id uuid default gen_random_uuid(), organization_id uuid, kind text, name text, owner_id uuid, visibility text, details jsonb, archived boolean default false, created_at timestamp with time zone, updated_at timestamp with time zone, stage_id uuid, created_by uuid);
create table public.sales_relations(record_id uuid, related_id uuid, relation text);
create table public.sales_research_runs(id uuid default gen_random_uuid(), company_id uuid, organization_id uuid, actor_id uuid, mode text, prompt_hash text, reserved bigint, actual bigint, status text, result jsonb, created_at timestamp with time zone, contact_id uuid, prospect_id uuid, web_check_id uuid);
create table public.sales_stages(id uuid default gen_random_uuid(), pipeline_id uuid, name text, "position" integer, outcome text, retired boolean);
create table public.sales_tasks(id uuid default gen_random_uuid(), record_id uuid, activity_id uuid, assignee_id uuid, title text, due_at timestamp with time zone, priority text, completed_at timestamp with time zone, work_type text);
create table sales_private.acquisition_policies(org_id uuid, agent_id uuid, batch_id uuid, sector text, city text, timezone text, weekdays integer[], normal_limit integer, interest_threshold integer, reduced_limit integer, enabled boolean, changed_by uuid, changed_at timestamp with time zone, generation_state text, generation_enabled boolean);
create table sales_private.callhippo_agents(organization_id uuid, user_id uuid, provider_agent_id text, provider_email text, from_number text, configured_by uuid, updated_at timestamp with time zone);
create table sales_private.callhippo_attempts(id uuid default gen_random_uuid(), organization_id uuid, actor_id uuid, contact_id uuid, request_id uuid, provider_agent_id text, from_number text, to_number text, state text, call_sid text, activity_id uuid, created_at timestamp with time zone, updated_at timestamp with time zone);
create table sales_private.callhippo_outcomes(entry_id uuid, actor_id uuid, contact_id uuid, payload jsonb, activity_id uuid, task_id uuid, created_at timestamp with time zone);
create table sales_private.delivery_intake(deal uuid, project uuid, org uuid, receiver uuid, package jsonb, sent_by uuid, sent_at timestamp with time zone, accepted_at timestamp with time zone, kickoff uuid, due date);
create table sales_private.intel(subject uuid, org uuid, pool boolean, budget uuid, fingerprint text, state text, ticket uuid, started timestamp with time zone, finished timestamp with time zone, tries integer, report jsonb, ai_run uuid, hunter_half integer, hunter_kind text, hunter_result text, ai_state text, owner_only boolean);
create table sales_private.intel_batch(id uuid default gen_random_uuid(), org uuid, manager uuid, ends timestamp with time zone, enabled boolean, max_micro bigint, max_half integer, created timestamp with time zone);
create table sales_private.invitations(organization_id uuid, email text, invitation_nonce uuid, access_level text, invited_by uuid, expires_at timestamp with time zone, user_id uuid);
create table sales_private.preparation(contact uuid, org uuid, actor uuid, ticket uuid, state text, started timestamp with time zone, tries integer, report jsonb, source text, finished timestamp with time zone);
create table sales_private.prospect_requests(org_id uuid, request_id uuid, actor uuid, fingerprint text, result jsonb);
create table sales_private.prospects(id uuid default gen_random_uuid(), org_id uuid, batch uuid, label text, person jsonb, match_keys text[], evidence jsonb, state text, contact_id uuid, revision integer default 1, history jsonb, created_at timestamp with time zone);
create table sales_private.receipt_review(org uuid, sid text, actor uuid, evidence text, reviewed_at timestamp with time zone, resolution text);
create table sales_private.sales_commands(actor uuid, request uuid, contact uuid, payload jsonb, saved timestamp with time zone);
create table sales_private.sales_meetings(id uuid default gen_random_uuid(), org uuid, contact uuid, booked_by uuid, closer uuid, starts timestamp with time zone, ends timestamp with time zone, zone text, link text, invite text, problem text, answer text, next_step text, state text, revision integer default 1, deal uuid, accepted_at timestamp with time zone, result text);
create table sales_private.sales_stops(contact uuid, org uuid, channel text, keys text[], actor uuid, stopped timestamp with time zone);
alter table sales_private.intel_batch add primary key(id);
alter table sales_private.sales_commands add unique(actor,request);
create function public.has_organization_role(uuid,text[]) returns boolean language sql as $$select exists(select from public.organization_memberships where organization_id=$1 and user_id=auth.uid() and role=any($2) and status='active')$$;
CREATE OR REPLACE FUNCTION public.sales_invited_role(org uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select i.access_level from sales_private.invitations i
 where i.organization_id=org and i.user_id=auth.uid() and i.access_level in ('manager','rep')
$function$
;
create function public.sales_role(uuid) returns text language sql as $$select coalesce(public.sales_invited_role($1),case when public.has_organization_role($1,array['system_owner']) then 'admin' end)$$;
create function sales_private.intel_key(jsonb) returns text language sql as $$select md5($1::text)$$;
create function sales_private.call_number(text) returns text language sql as $$select nullif(regexp_replace($1,'[^0-9]','','g'),'')$$;
create function sales_private.prospect_keys(jsonb) returns text[] language sql as $$select array['p:'||coalesce($1->>'phone',$1->>'main_phone')]$$;
create function sales_private.prospect_conflict(jsonb,text[],uuid) returns text language sql as $$select null::text$$;
create function sales_private.prospect_blocked(jsonb) returns boolean language sql as $$select false$$;
create function sales_private.contact_agents(uuid) returns table(id uuid,label text) language sql as $$select user_id,email from sales_private.invitations where organization_id=$1 and access_level='rep'$$;
create function sales_private.callhippo_role(uuid,uuid) returns text language sql as $$select access_level from sales_private.invitations where organization_id=$1 and user_id=$2$$;
CREATE OR REPLACE FUNCTION sales_private.business_outcome(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select coalesce(nullif(trim(d->>'rep_outcome'),''),nullif(trim(d->>'outcome'),''))
$function$;
CREATE OR REPLACE FUNCTION sales_private.sales_category(outcome text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case outcome when 'Callback requested' then 'promise' when 'Interested' then 'interested'
 when 'Appointment booked' then 'appointment' when 'Not interested' then 'declined'
 when 'No answer' then 'retry' when 'Left voicemail' then 'retry' when 'Nurture' then 'nurture' else 'task' end
$function$;
CREATE OR REPLACE FUNCTION sales_private.sales_declined(c uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select coalesce((select lower(sales_private.business_outcome(a.details)) in ('declined','not interested')
 from (
 select x.id,x.details,x.occurred_at from public.sales_activities x where x.record_id=c
 union all select x.id,x.details,x.occurred_at from public.sales_activity_links l join public.sales_activities x on x.id=l.activity_id where l.record_id=c and x.record_id<>c
 ) a where lower(sales_private.business_outcome(a.details)) in ('declined','not interested','reopened')
 order by greatest(a.occurred_at,(select max(x.created_at) from sales_private.callhippo_outcomes x where x.activity_id=a.id)) desc,a.id desc limit 1),false)
$function$;
CREATE OR REPLACE FUNCTION sales_private.sales_keys(d jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select array(select k from unnest(sales_private.prospect_keys(d)) k where left(k,2) in ('p:','e:'))
$function$;
CREATE OR REPLACE FUNCTION sales_private.sales_stopped(o uuid, c uuid, d jsonb, ch text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select sales_private.prospect_blocked(case when ch='phone' then d-'unsubscribed' else d-'do_not_call'-'dnc' end)
 or (ch='email' and lower(coalesce(d->>'do_not_email','')) in ('true','yes','1'))
 or exists(select from sales_private.sales_stops s where s.org=o and s.channel in ('all',ch)
 and (s.contact=c or s.keys && sales_private.sales_keys(d)))
$function$;
\ir ../../supabase/migrations/20261220100100_sales_review_access.sql
\ir ../../supabase/migrations/20261220100200_sales_team_metrics.sql
\ir ../../supabase/migrations/20261220100300_sales_call_results.sql
insert into public.organization_memberships(organization_id,user_id,role,status) values('10000000-0000-4000-8000-000000000001',gen_random_uuid(),'system_owner','active');
insert into sales_private.invitations(organization_id,user_id,email,access_level) select '10000000-0000-4000-8000-000000000001',gen_random_uuid(),t||'@example.net',t from unnest(array['manager','rep']) t;
insert into auth.users select user_id,email,now() from sales_private.invitations;
do $accept$
declare o uuid='10000000-0000-4000-8000-000000000001'; mgr uuid; rep uuid; own uuid; q uuid=gen_random_uuid(); p sales_private.prospects; item jsonb; b jsonb; c uuid; r uuid; k text; payload jsonb;
begin
 select user_id into strict own from public.organization_memberships where organization_id=o and role='system_owner' and status='active' limit 1;
 select user_id into strict mgr from sales_private.invitations where organization_id=o and access_level='manager' and user_id is not null limit 1;
 select user_id into strict rep from sales_private.invitations where organization_id=o and access_level='rep' and user_id is not null limit 1;
 perform set_config('request.jwt.claims',json_build_object('sub',mgr,'role','anka_sales_only')::text,true);
 perform public.sales_prospect_action(o,q,'import','[{"source":"Other","source_url":"https://qa.example.net","source_date":"2026-12-01","company":"QA Review Desk","main_phone":"+15125550176","industry":"HVAC","city":"Austin"}]','QA temporary');
 select * into strict p from sales_private.prospects where batch=q;
 perform set_config('request.jwt.claims',json_build_object('sub',own,'role','authenticated')::text,true);
 perform public.sales_team_roster(o);
 if public.sales_prospect_list(o,q)#>>'{0,state}' is distinct from 'review' then raise exception 'No review';end if;
 b=public.sales_work_board(o);
 if b->>'review_access' is distinct from 'true' or not b?'stock' then raise exception 'No metrics';end if;
 item=jsonb_build_array(jsonb_build_object('id',p.id,'revision',p.revision,'agent',rep));
 perform public.sales_prospect_action(o,gen_random_uuid(),'approve',item);
 perform public.sales_prospect_action(o,gen_random_uuid(),'assign',jsonb_set(item,'{0,revision}',to_jsonb(p.revision+1)));
 select contact_id into strict c from sales_private.prospects where batch=q;
 perform set_config('request.jwt.claims',json_build_object('sub',rep,'role','anka_sales_only')::text,true);
 begin perform public.sales_prospect_list(o,q);raise exception 'Leak';exception when others then if sqlerrm not like 'Sales manager required%' then raise;end if;end;
 b=public.sales_work_board(o);
 if b->>'review_access' is distinct from 'false' or b->>'activity_totals' is not null or public.sales_work_board(o,c)#>>'{rows,0,details,phone}' is distinct from '+15125550176' then raise exception 'Wrong access';end if;
 r=gen_random_uuid();
 payload=jsonb_build_object('op','book','call_result','Meeting requested','direction','outgoing','owner',mgr,'zone','America/Chicago','due',now()+interval '2 days','end',now()+interval '2 days 1 hour','invite','pending','problem','Estimate delays','answer','Interested','step','Review');
 perform public.sales_work_action(c,r,payload);
 perform public.sales_work_action(c,r,payload);
 if (select count(*) from sales_private.sales_meetings where contact=c)<>1 or (select count(*) from public.sales_activities where record_id=c and kind='Call')<>1 then raise exception 'Request replay';end if;
 r=gen_random_uuid();
 insert into public.sales_activities(id,record_id,author_id,kind,occurred_at,details) values(r,c,rep,'Call',now(),'{"source":"CallHippo","outcome":"completed","direction":"outgoing","duration_seconds":23}');
 perform public.sales_work_action(c,gen_random_uuid(),jsonb_build_object('op','log','kind','Call','provider',r,'outcome','Gatekeeper'));
 if (select details->>'rep_outcome' from public.sales_activities where id=r) is distinct from 'Gatekeeper' then raise exception 'Provider result';end if;
 foreach k in array array['Gatekeeper','Wrong number','Do not call'] loop
 r=gen_random_uuid();payload=jsonb_build_object('op','log','kind','Call','direction','outgoing','outcome',k,'note','QA test');
 perform public.sales_work_action(c,r,payload);
 perform public.sales_work_action(c,r,payload);
 if k='Wrong number' and public.sales_work_board(o,c)#>>'{rows,0,blocker}' is distinct from 'Wrong number' then raise exception 'Phone correction missing';end if;
 end loop;
 if public.sales_work_board(o,c)#>>'{rows,0,blocker}' is distinct from 'Phone restricted' then raise exception 'Stop missing';end if;
end $accept$;
rollback;

create table public.sales_research_entries(
 id uuid primary key,
 company_id uuid not null references public.sales_records(id),
 kind text not null check(kind in ('brief','message','call','handoff','audit')),
 payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=65536),
 author_id uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default clock_timestamp()
);
create index sales_research_history on public.sales_research_entries(company_id,created_at desc,id);
alter table public.sales_research_entries enable row level security;
revoke all on public.sales_research_entries from public,anon,authenticated;
grant select on public.sales_research_entries to authenticated;
create policy sales_research_read on public.sales_research_entries for select to authenticated using(public.sales_can_edit(company_id));

create function public.sales_research_save(request_id uuid,company uuid,entry_kind text,body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare rec public.sales_records;previous public.sales_research_entries; evidence jsonb; brief public.sales_research_entries; answer public.sales_research_entries; snapshot jsonb=body; contact uuid; activity uuid;
begin
 select * into strict rec from public.sales_records where id=company and kind='company' and not archived for share;
 if not coalesce(public.sales_admin(rec.organization_id) or (public.sales_role(rec.organization_id)='rep' and rec.owner_id=auth.uid()),false) then raise exception 'Assigned Sales rep or administrator required';end if;
 if request_id is null or body is null or jsonb_typeof(body)<>'object' or octet_length(body::text)>48000 then raise exception 'Invalid research entry';end if;
 perform pg_advisory_xact_lock(hashtextextended(request_id::text,0));
 select * into previous from public.sales_research_entries where id=request_id;
 if found then
 if previous.company_id<>company or previous.kind<>entry_kind or previous.author_id<>auth.uid() or (previous.payload-'saved_brief'-'saved_call'-'activity_id') is distinct from body then raise exception 'Retry must match original entry';end if;
 return request_id;
 end if;
 if body ?| array['saved_brief','saved_call','activity_id'] then raise exception 'Reserved snapshot field';end if;
 if entry_kind='brief' then
 if coalesce(body->>'match','') not in ('confirmed','ambiguous','unconfirmed') or jsonb_typeof(body->'evidence') is distinct from 'array' or jsonb_array_length(body->'evidence')>3 then raise exception 'Invalid match or evidence';end if;
 if (select count(*) from jsonb_array_elements(body->'evidence') e where e->>'role'='strength')>1 or (select count(*) from jsonb_array_elements(body->'evidence') e where e->>'role'='observation')>2 then raise exception 'Choose one strength and up to two observations';end if;
 for evidence in select value from jsonb_array_elements(body->'evidence') loop
 if body->>'match'<>'confirmed' or coalesce(evidence->>'role','') not in ('strength','observation') or coalesce(evidence->>'url','')!~'^https?://[^[:space:]/]+' or nullif(trim(evidence->>'text'),'') is null or coalesce(evidence->>'date','')!~'^\d{4}-\d{2}-\d{2}$' or (evidence->>'date')::date>current_date then raise exception 'Each reviewed finding needs a matched company, URL, date and observation';end if;
 end loop;
 elsif entry_kind='call' then
 if nullif(trim(body->>'outcome'),'') is null or nullif(trim(body->>'next'),'') is null or nullif(body->>'due','') is null then raise exception 'Outcome, next action and deadline required';end if;
 contact=nullif(body->>'contact','')::uuid;
 if contact is not null and not exists(select from public.sales_relations l join public.sales_records r on r.id=l.record_id where l.related_id=company and l.relation='company' and r.id=contact and r.kind='contact' and r.organization_id=rec.organization_id and (public.sales_admin(rec.organization_id) or r.visibility='team' or r.owner_id=auth.uid())) then raise exception 'Choose a visible contact linked to this company';end if;
 activity=public.sales_log_linked_entry(request_id,company,'Call',(body->>'at')::timestamptz,body->>'outcome',jsonb_build_object('outcome',body->>'outcome','participants',body->>'speaker','confirmed_answer',body->>'answer'),body->>'next',(body->>'due')::timestamptz,case when contact is null then '{}'::uuid[] else array[contact] end);
 snapshot=body||jsonb_build_object('activity_id',activity);
 elsif entry_kind in ('audit','handoff') then
 select * into strict brief from public.sales_research_entries where company_id=company and kind='brief' and id=(body->>'brief_id')::uuid;
 select * into strict answer from public.sales_research_entries where company_id=company and kind='call' and id=(body->>'call_id')::uuid;
 if nullif(trim(answer.payload->>'answer'),'') is null or nullif(trim(answer.payload->>'speaker'),'') is null then raise exception 'Record a named prospect answer before handoff or audit';end if;
 if entry_kind='handoff' and nullif(trim(body->>'appointment'),'') is null then raise exception 'Appointment details required';end if;
 if entry_kind='audit' and nullif(trim(body->>'draft'),'') is null then raise exception 'Reviewable audit text required';end if;
 snapshot=body||jsonb_build_object('saved_brief',brief.payload,'saved_call',answer.payload);
 elsif entry_kind='message' then
 if nullif(trim(body->>'question'),'') is null then raise exception 'Enter a research question';end if;
 else raise exception 'Unknown research action';end if;
 insert into public.sales_research_entries(id,company_id,kind,payload) values(request_id,company,entry_kind,snapshot);
 return request_id;
end $$;
revoke all on function public.sales_research_save(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.sales_research_save(uuid,uuid,text,jsonb) to authenticated;

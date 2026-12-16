-- Read only the current contact's saved audit, disposition notes and completed follow-ups.
create function public.sales_call_context(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.sales_records; actor uuid=auth.uid(); access_name text;
begin
 if actor is null or auth.jwt()->>'client_id' is not null or auth.jwt()->>'role' in ('hybrid_mcp','anka_design_only') then raise insufficient_privilege;end if;
 select * into r from public.sales_records where id=target and kind='contact' and not archived;
 if not found then raise insufficient_privilege;end if;
 access_name=public.sales_role(r.organization_id);
 if not (coalesce(access_name,'') in ('admin','manager') or (coalesce(access_name,'')='rep' and r.owner_id is not distinct from actor)) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'audit',(select jsonb_build_object('industry',a.result->'industry','firm',a.result->'firm','site',a.result->'site','evidence',a.result->'evidence','identities',a.result->'identities',
    'question',a.result->'question','listen',a.result->'listen','hypothesis',a.result->'hypothesis','created_at',a.created_at)
    from public.sales_research_runs a where a.organization_id=r.organization_id and a.contact_id=r.id and a.status='complete' and a.mode='research'
    order by a.created_at desc limit 1),
  'history',coalesce((select jsonb_agg(h order by h.occurred_at desc) from
   (select a.id,a.kind,a.summary,a.occurred_at,a.details->>'rep_notes' notes,sales_private.business_outcome(a.details) outcome
    from public.sales_activities a where a.record_id=r.id order by a.occurred_at desc limit 30) h),'[]'),
  'completed',coalesce((select jsonb_agg(t order by t.completed_at desc) from
   (select t.id,t.title,t.due_at,t.completed_at from public.sales_tasks t where t.record_id=r.id and t.completed_at is not null order by t.completed_at desc limit 15) t),'[]')
 );
end $$;
revoke all on function public.sales_call_context(uuid) from public,anon;
grant execute on function public.sales_call_context(uuid) to authenticated,anka_sales_only;

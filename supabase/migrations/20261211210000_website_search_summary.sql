-- Aggregate only the currently authorized project Search Console snapshot.
create function public.website_search_summary(p_org uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job private.gsc_imports; ctx jsonb; report jsonb;
begin
 perform private.website_read_authorized(p_org,p_project);
 for job in select * from private.gsc_imports where project_id=p_project and phase='done'
   order by end_date desc,synced_at desc loop
   begin ctx:=private.gsc_active_scope(p_org,p_project,job.binding_id);
   exception when no_data_found or raise_exception or insufficient_privilege or invalid_parameter_value then continue; end;
   if (ctx->>'revision')::int is distinct from job.revision then continue;end if;
   with totals as (
     select page,clicks,impressions,position from private.gsc_import_rows where run_id=job.id and query=''
   ), queries as (
     select query,page,clicks,impressions,position from private.gsc_import_rows
     where run_id=job.id and query<>'' order by clicks desc nulls last,impressions desc nulls last,query,page limit 20
   ) select jsonb_build_object('start',job.start_date,'end',job.end_date,'synced',job.synced_at,
     'clicks',sum(clicks),'impressions',sum(impressions),'position',
     sum(position*impressions) filter(where position is not null)/nullif(sum(impressions) filter(where position is not null),0),
     'pages',coalesce((select jsonb_agg(to_jsonb(t) order by t.clicks desc nulls last,t.impressions desc nulls last,t.page) from
       (select * from totals order by clicks desc nulls last,impressions desc nulls last,page limit 20)t),'[]'::jsonb),
     'queries',coalesce((select jsonb_agg(to_jsonb(q) order by q.clicks desc nulls last,q.impressions desc nulls last,q.query,q.page) from queries q),'[]'::jsonb))
     into report from totals;
   return report;
 end loop;
 return null;
end;$$;
revoke all on function public.website_search_summary(uuid,uuid) from public,anon;
grant execute on function public.website_search_summary(uuid,uuid) to authenticated;
notify pgrst,'reload schema';

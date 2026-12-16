-- Legacy commands have no phase evidence. In particular, no row never proves no dispatch.
create table private.website_publication_phases (
 command_id uuid not null references private.website_publication_commands(id),
 phase text not null check(phase in ('preflight','dispatch_boundary','closed_before_admission')),
 closure_sha256 text,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(command_id, phase),
 check(case when phase='closed_before_admission' then closure_sha256 is not null and closure_sha256 ~ '^[a-f0-9]{64}$' else closure_sha256 is null end)
);
alter table private.website_publication_phases enable row level security;
revoke all on private.website_publication_phases from public,anon,authenticated,service_role;
create trigger publication_phase_immutable before update or delete on private.website_publication_phases for each row execute function private.website_native_immutable();

create function public.website_publication_phase(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_request_id uuid,p_phase text,p_closure_sha256 text default null)
returns text language plpgsql security definer set search_path='' as $$
declare c private.website_publication_commands; current_phase text;
begin
 select cmd.* into strict c from private.website_publication_commands cmd
 join private.website_publication_reviews r on r.id=cmd.review_id
 join private.website_publication_targets t on t.id=r.target_id
 where cmd.request_id=p_request_id and cmd.created_by=p_actor_id and t.organization_id=p_organization_id
 and t.project_id=p_project_id and t.engagement_id=p_engagement_id for update of cmd;
 select phase into current_phase from private.website_publication_phases where command_id=c.id
 order by case phase when 'closed_before_admission' then 1 when 'dispatch_boundary' then 2 else 3 end limit 1;
 if p_phase='read' then return current_phase; end if;
 if p_phase='closed_before_admission' and current_phase='closed_before_admission' then
  if exists(select 1 from private.website_publication_phases where command_id=c.id and phase=p_phase and closure_sha256=p_closure_sha256) then return current_phase; end if;
  raise exception 'Original closure proof differs';
 end if;
 if exists(select 1 from private.website_publication_results where command_id=c.id)
 or (p_phase='preflight' and current_phase is not null)
 or (p_phase='dispatch_boundary' and (current_phase is distinct from 'preflight' or clock_timestamp()>=c.created_at+interval '10 minutes'))
 or (p_phase='closed_before_admission' and clock_timestamp()<c.created_at+interval '10 minutes') then
  raise exception 'Original publication phase cannot advance';
 end if;
 insert into private.website_publication_phases(command_id,phase,closure_sha256) values(c.id,p_phase,p_closure_sha256);
 return p_phase;
end$$;
revoke all on function public.website_publication_phase(uuid,uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.website_publication_phase(uuid,uuid,uuid,uuid,uuid,text,text) to service_role;

-- A card may serve as evidence for a phase without running a pipeline step.
-- Existing cards and their workflow status are preserved.
begin;
set local lock_timeout = '5s';

alter table public.work_items add column pipeline_evidence_phase_key text;

-- Materialize the canonical keys in the constraint so normal card writes need
-- no access to the private catalog function. Extend it when adding phases.
do $migration$
declare
  phase_keys text[];
begin
  select array_agg(phase->>'key' order by phase->>'key') into phase_keys
  from jsonb_array_elements(private.project_stage_phase_catalog()) as phase;
  if coalesce(cardinality(phase_keys), 0) = 0 or array_position(phase_keys, null) is not null then
    raise exception 'A nonempty stage phase catalog with valid keys is required';
  end if;
  execute format(
    'alter table public.work_items add constraint work_items_pipeline_evidence_phase_check
     check (pipeline_evidence_phase_key = any (%L::text[]))',
    phase_keys
  );
end;
$migration$;

comment on column public.work_items.pipeline_evidence_phase_key is
  'Optional canonical phase for displaying this existing card as evidence. Does not satisfy a stage or change its workflow status.';
commit;

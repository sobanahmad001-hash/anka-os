begin;
set local lock_timeout='5s';

alter table private.website_design_publication_sources
  drop constraint website_design_publication_sources_proof_check,
  add constraint website_design_publication_sources_proof_check check (
    jsonb_typeof(proof)='object' and (
      octet_length(proof::text)<200000 or (
        (proof#>>'{manifest,schema}') is not distinct from 'anka-page-design-publication-v1'
        and (proof#>>'{manifest,renderer}') is not distinct from 'anka-figma-blocks-v1'
        and jsonb_typeof(proof#>'{manifest,page,post_content}') is not distinct from 'string'
        and octet_length(proof#>>'{manifest,page,post_content}') between 1 and 300000
        -- Bound metadata separately from JSON escaping of the approved WordPress markup.
        and octet_length((proof #- '{manifest,page,post_content}')::text)<=32768
        and octet_length(proof::text)<=632768
      )
    )
  );

commit;

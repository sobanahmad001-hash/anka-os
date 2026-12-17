-- Expand only Sphere's eligible creative routes. Existing approvals, model IDs,
-- prep authorizations, dispatch receipts and spending limits stay pinned.
alter table private.sphere_prep_checks
 add column verify_astra boolean not null default false,
 add column astra_verified_at timestamptz;

do $migration$
declare spec record; before_sql text; after_sql text;
begin
 for spec in select * from (values
   ('public.team_work_collaboration(uuid,text,uuid,text,jsonb)','f62e7bb9cc5608e71ae551e648ded03e'),
   ('public.sphere_prepare(uuid,text,jsonb)','6de35931d8d951ff2cd5e2931447346e'),
   ('private.sphere_prep_valid(private.sphere_prep_policy)','06cf2d19e92f08368cd6e1798a95eba3'),
   ('private.sphere_prep_probe(text)','f14392205b23d05209da83984b66ab11'),
   ('public.sphere_prep_check(uuid,uuid,text,jsonb)','903dcae8fcf4c20c801f969c3d2a3333')
 ) s(signature,digest) loop
   select pg_get_functiondef(p.oid) into strict before_sql from pg_proc p
    where p.oid=spec.signature::regprocedure and md5(p.prosrc)=spec.digest and p.prosecdef=(spec.signature not like 'private.sphere_prep_valid(%');
   after_sql:=replace(before_sql,$from$'gpt-6-luna','gpt-6.1-sol'$from$,$to$'gpt-6-luna','gpt-6.1-sol','gpt-6.3-astra'$to$);
   if spec.signature like 'public.team_work_collaboration(%' then
     after_sql:=replace(before_sql,$from$m.model_id='gpt-6.1-sol'$from$,$to$m.model_id in ('gpt-6.1-sol','gpt-6.3-astra')$to$);
     if array_length(string_to_array(after_sql,'gpt-6.3-astra'),1)<>3 then raise exception 'Unexpected file or research route';end if;
   elsif spec.signature like 'public.sphere_prep_check(%' then
     -- A one-shot private flag requests a model catalog lookup. Ordinary hourly
     -- checks contact no provider. The worker cannot grant access on its own.
     after_sql:=replace(after_sql,$from$'model',chk.model);$from$,$to$'model',chk.model,
       'verify_astra',chk.verify_astra and chk.model='gpt-6.1-sol');$to$);
     after_sql:=replace(after_sql,$from$set state=p_input->>'status',checked=$from$,$to$set
       astra_verified_at=case when not chk.verify_astra then chk.astra_verified_at
         when chk.model='gpt-6.1-sol' and p_input->>'status'='configured' and p_input->'astra'='true'::jsonb then clock_timestamp() end,
       verify_astra=false,state=p_input->>'status',checked=$to$);
     if strpos(after_sql,'verify_astra=false')=0 or strpos(after_sql,'chk.verify_astra and')=0 then raise exception 'Unexpected challenge contract';end if;
   end if;
   if before_sql=after_sql then raise exception 'Unknown Sphere policy %',spec.signature;end if;
   execute after_sql;
 end loop;
end;$migration$;

begin;
-- Require a project-paired receiver for every 7.1.5 binding. An opted-in site
-- is bound as a new immutable target and existing draft-only rows stay draft-only.
create or replace function public.bind_website_publication_target(p_organization_id uuid,p_project_id uuid,p_engagement_id uuid,p_actor_id uuid,p_connection_id uuid,p_connection_revision timestamptz,p_identity jsonb,p_confirmed boolean,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;prior private.website_publication_targets;row private.website_publication_targets;digest text;
begin
 perform private.website_publication_actor(p_organization_id,p_project_id,p_engagement_id,p_actor_id);
 if p_confirmed is distinct from true or p_request_id is null or p_identity is null or jsonb_typeof(p_identity)<>'object' or octet_length(p_identity::text)>2000 then raise exception 'Explicit reviewed production binding required' using errcode='22023';end if;
 if (select count(*) from jsonb_object_keys(p_identity))<>9 or not p_identity?&array['protocol','receiver_version','environment','wordpress_version','php_version','compiler','base_url','site_id','publication_enabled']
 or p_identity->>'receiver_version' is distinct from '1.0.0' or p_identity->>'protocol' is distinct from 'anka-publication-v1' or p_identity->>'environment' is distinct from 'production'
 or not ((p_identity->>'wordpress_version' is not distinct from '7.1.3' and p_identity->'publication_enabled' is not distinct from 'true'::jsonb)
         or (p_identity->>'wordpress_version' is not distinct from '7.1.5' and coalesce(p_identity->'publication_enabled' in ('true'::jsonb,'false'::jsonb),false))) or coalesce(p_identity->>'php_version','')!~'^8\.3\.[0-9]+$'
 or p_identity->>'compiler' is distinct from 'anka-native-block-v1'
 or p_identity->>'site_id' is null or p_identity->>'site_id'!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 then raise exception 'Exact enabled production receiver identity required' using errcode='22023';end if;
 c:=private.website_publication_connection(p_organization_id,p_project_id,p_engagement_id,p_actor_id,p_connection_id);
 if p_identity->>'wordpress_version'='7.1.5' and
    (c->'project_publication' is distinct from 'true'::jsonb or c->>'site_id' is distinct from p_identity->>'site_id')
 then raise exception 'WordPress 7.1.5 requires this project’s paired site' using errcode='42501';end if;
 if p_connection_revision is distinct from (c->>'revision')::timestamptz or p_identity->>'base_url' is distinct from c->>'base_url' then raise exception 'Production identity or connection changed' using errcode='40001';end if;
 digest:=encode(sha256(convert_to(jsonb_build_array(p_organization_id,p_project_id,p_engagement_id,p_connection_id,p_connection_revision,p_identity,p_confirmed)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('website-publication-bind-request:'||p_actor_id::text||':'||p_request_id::text,0));
 select * into prior from private.website_publication_targets where created_by=p_actor_id and request_id=p_request_id;
 if found then
  if prior.request_sha256<>digest then raise exception 'Original production binding request has different inputs' using errcode='23505';end if;
  return to_jsonb(prior);
 end if;
 -- Lock exact origin globally, independent of organization or connection ID.
 perform pg_advisory_xact_lock(hashtextextended('website-publication-origin:'||(p_identity->>'base_url'),0));
 perform pg_advisory_xact_lock(hashtextextended('website-publication-site:'||(p_identity->>'site_id'),0));
 if exists(select 1 from private.website_publication_targets x where (x.base_url=p_identity->>'base_url' or x.site_id=(p_identity->>'site_id')::uuid) and (x.organization_id<>p_organization_id or x.project_id<>p_project_id or x.engagement_id<>p_engagement_id)) then raise exception 'Production site already belongs to another retained project binding' using errcode='42501';end if;
 insert into private.website_publication_targets(organization_id,project_id,engagement_id,connection_id,connection_revision,site_id,base_url,version_number,identity,request_id,request_sha256,created_by)
 values(p_organization_id,p_project_id,p_engagement_id,p_connection_id,p_connection_revision,(p_identity->>'site_id')::uuid,p_identity->>'base_url',1+(select coalesce(max(version_number),0) from private.website_publication_targets where organization_id=p_organization_id and project_id=p_project_id and connection_id=p_connection_id),p_identity,p_request_id,digest,p_actor_id) returning * into row;
 return to_jsonb(row);
end$$;
commit;

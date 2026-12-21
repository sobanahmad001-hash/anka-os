import {baseSql} from './sphere-portfolio.mjs'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
const sql=[...baseSql,read('../supabase/migrations/20261221180000_sphere_internal.sql'),read('sphere-internal.sql'),`
create role hybrid_mcp;
create table private.hybrid_oauth_grants(user_id uuid,client_id uuid,project_id uuid,organization_id uuid,updated_at timestamptz,revoked_at timestamptz,can_save boolean default false);
create or replace function auth.jwt() returns jsonb language sql as $$select jsonb_strip_nulls(jsonb_build_object('client_id',nullif(current_setting('fixture.client',true),'')))$$;
create function private.require_hybrid_oauth_grant(uuid,uuid,boolean) returns void language plpgsql as $$begin if auth.role()<>'hybrid_mcp' or not exists(select from private.hybrid_oauth_grants where user_id=auth.uid() and client_id::text=auth.jwt()->>'client_id' and organization_id=$1 and project_id=$2 and revoked_at is null and (not $3 or can_save)) then raise insufficient_privilege;end if;end;$$;
`,read('../supabase/migrations/20261221181000_sphere_exchange.sql'),read('sphere-exchange.sql'),'rollback;']
const r=spawnSync(process.env.PSQL||'psql',['-X','-q','-v','ON_ERROR_STOP=1'],{input:sql.join('\n'),encoding:'utf8',maxBuffer:20e6})
if(r.status!==0)throw r.error||Error(r.stderr)
console.log('Passed channel proposal, authority, isolation, retry, conflict and approval history')

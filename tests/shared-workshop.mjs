// Disposable PostgreSQL only, with the same DDL as the team release tests.
import {baseSql} from './sphere-portfolio.mjs'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const migration=name=>file('../supabase/migrations/'+name+'.sql')
const setup=[
 ...baseSql,
 'create table private.sphere_production_log(project_id uuid,active jsonb,decisions jsonb,revision int);',
 migration('20261220155000_sphere_workshop_topics'),
 'create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);',
 migration('20261220170000_sphere_workshop_files'),
 file('sphere-workshop.sql'),file('sphere-workshop-files.sql'),
 // Mirror the production timestamp missing in the original Project Work fixture.
 "alter table private.work_content_versions add column if not exists created_at timestamptz default now();",
 `create table private.work_figma_files(project_id uuid primary key,connection_id uuid,file_key text,revision bigint);
 create table private.delivery_sources(project_id uuid,revision bigint,file_key text,file_version text,catalog jsonb,checked timestamptz,pins jsonb);
 create table private.delivery_brand(project_id uuid,source_revision bigint,file_key text,file_version text,frames jsonb,guide text,version integer);`,
 migration('20261221020000_sphere_brand_frames').split('alter table private.delivery_brand')[1].split('-- Keep the existing authorization')[0].replace(/^ add column/,'alter table private.delivery_brand add column'),
 migration('20261221115500_sphere_figma_frame_evidence').split('do $patch$')[0],
 migration('20261221143000_sphere_shared_workshop'),
 file('team-delivery.sql').split('end;$$;')[0]+'end;$$; reset role;',
 file('shared-workshop.sql'),'rollback;'
]
const input=setup.join('\n')
const run=spawnSync(process.env.PSQL||'psql',['-X','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8'})
if(run.error)throw run.error
if(run.status!==0){console.error(run.stderr);process.exit(1)}
console.log('HomeSentra rehearsal passed: shared reading, private AI, team files, replies, access and role boundaries.')

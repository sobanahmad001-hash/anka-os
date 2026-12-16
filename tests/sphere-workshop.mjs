import {baseSql} from './sphere-portfolio.mjs'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
const read=file=>readFileSync(new URL(file, import.meta.url),'utf8')
const sql=[...baseSql,
 'create table private.sphere_production_log(project_id uuid,active jsonb,decisions jsonb,revision int);',
 read('../supabase/migrations/20261220155000_sphere_workshop_topics.sql'),
 read('sphere-workshop.sql'),'rollback;']
const run=spawnSync(process.env.PSQL || 'psql',['-X','-v','ON_ERROR_STOP=1'],{input:sql.join('\n'),encoding:'utf8'})
if(run.error)throw run.error
if(run.status!==0){console.error(run.stderr);process.exit(1)}
console.log('Passed private workshop topics, access, version checks and website research dispatch')

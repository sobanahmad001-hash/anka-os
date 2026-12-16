// Run on an empty, disposable database with pgcrypto. No application account is needed.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {assignedCardSql} from './assigned-design-card.mjs'

const read = path => readFileSync(new URL(path,import.meta.url),'utf8')
const migrations = '../supabase/migrations/'
function routine(file,name,schema='public') {
  const sql=read(migrations+file)
  const match=sql.match(new RegExp('create (?:or replace )?function '+schema+'[.]'+name+'[(][^]*?as ([$]\\w*[$])[^]*?\\1\\s*;', 'i'))
  if(!match) throw Error('Missing fixture dependency '+name)
  return match[0].replace(/^create function/i,'create or replace function')
}
const sql=[
  assignedCardSql.replace(/rollback;\s*$/i,''),
  read('team-release-setup.sql'),
  routine('20260904130000_p7_governed_deliverable_release.sql','review_governed_deliverable_version'),
  routine('20261208191021_website_page_content.sql','website_page_content_state'),
  routine('20261208191021_website_page_content.sql','approve_website_page_content'),
  read('marketing-manager-setup.sql'),
  routine('20260920012256_n2_governed_draft_projects.sql','activate_draft_project'),
  read('team-delivery-setup.sql'),
]
const suites = [
  'marketing-manager','team-handoffs','team-collaboration','team-delivery',
  'team-queues','team-figma','team-release-journey',
]
const tests = new Map(suites.map(name=>[name,read(name+'.sql').split('-- CHECKS')]))
for(const parts of tests.values()) if(parts.length>1) sql.push(parts[0])
const migrationFiles = [
  '20261216170000_team_manager.sql',
  '20261216170500_team_figma_selection.sql',
  '20261216171000_team_handoffs.sql',
  '20261216172000_team_collaboration.sql',
  '20261216173000_team_delivery.sql',
  '20261216174000_team_queues.sql',
  '20261216175000_team_figma.sql',
  '20261216175001_team_saved_work_history.sql',
]
for(const file of migrationFiles) {
  sql.push(read(migrations+file).replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
}
const authority='20260919145156_n1c_assignment_enforcement.sql'

for(const section of ['onboarding','planning','execution','evidence'])sql.push(read('sphere-'+section+'-setup.sql'))
sql.push(read(migrations+'20261217090100_sphere_team_operations.sql'))
sql.push(read('sphere-results-setup.sql'),read('sphere-portfolio-setup.sql'),read(migrations+'20261218090100_sphere_project_operations.sql'))
sql.push(read(migrations+'20261218090300_sphere_preparation_readiness.sql'))
sql.push('alter table public.organization_memberships add column if not exists updated_at timestamptz default now(); alter table auth.users add column if not exists deleted_at timestamptz, add column if not exists banned_until timestamptz;',
  read(migrations+'20261218090400_owner_wordpress_release_eligibility.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
export const suiteNames=['onboarding','planning','execution','recovery','publishers','portfolio-evidence','recurrence','sites','channels','prepare','results','website-checks','portfolio','accept','links','holds','media','ten']
sql.push(read(migrations+'20261218090500_work_wordpress_release_dependencies.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218090600_work_signed_draft_qa.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218090700_owner_page_copy_review.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
// The fixture message table has the same identity key as production.
sql.push('alter table private.project_shared_chat_messages add primary key(id);',read(migrations+'20261218090800_owner_external_figma_design.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218090900_signed_work_live_seo.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218091100_owner_work_copy_review.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218091300_read_only_external_figma_reference.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261218091500_sphere_direct_assignments.sql'))
suiteNames.push('direct')
sql.push('create role anka_sales_only; create table sales_private.invitations(organization_id uuid, user_id uuid unique,access_level text);',
  read(migrations+'20261218103000_sphere_owner_and_dual_manager.sql'))
suiteNames.push('owner-manager','calendar-handoff')
sql.push(read(migrations+'20261220111000_sphere_page_review_route.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
sql.push(read(migrations+'20261220163000_sphere_manager_copy_review.sql').replace(/^begin;\s*$/im,'').replace(/commit;\s*$/i,''))
suiteNames.push('manager-copy')
export const baseSql=sql.slice()
suiteNames.push('owner-wordpress','wordpress-dependencies','signed-draft','owner-page-copy')
suiteNames.push('external-figma','owner-work-copy')
export function suiteSql(name) {
  if(!suiteNames.includes(name))throw Error('Unknown suite')
  const sql=[]
  sql.push('savepoint suite;')
  if(name==='calendar-handoff'||name==='owner-manager'||name==='external-figma'||['manager-copy','planning','recurrence','owner-wordpress','signed-draft','owner-page-copy','owner-work-copy'].includes(name)) sql.push(
    routine(authority,'n1c_actor','private'),
    routine(authority,'n1c_require_scope','private'),
    routine(authority,'n1c_can_assign','private'),
    routine('20260919151214_n1c_project_department_participation.sql','n1c_can_assign_department','private'),
    routine('20261102193312_reviewed_pipeline_work_batches.sql','n1c_guard_assignment','private'),
    read('team-release-assignment.sql'),
  )
  if(name==='owner-manager')sql.push(
    routine('20260919142833_n1b_authority_administration.sql','n1b_require_admin','private'),
    routine('20260920012256_n2_governed_draft_projects.sql','create_draft_project'),
    routine('20260920012256_n2_governed_draft_projects.sql','n2_project_write_guard','private'),
    'create trigger n2_govern_project_write before insert or update on public.projects for each row execute function private.n2_project_write_guard();')
  sql.push(read('sphere-'+name+'.sql'),'rollback to suite; release savepoint suite;')
  return sql
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
sql.push(...suiteNames.flatMap(suiteSql),'rollback;')
const run=spawnSync(process.env.PSQL || 'psql',['-X','-v','ON_ERROR_STOP=1'],{input:sql.join('\n'),encoding:'utf8'})
if(run.error)throw run.error
if(run.status!==0){console.error(run.stderr);process.exit(1)}
console.log('Passed',suiteNames)
}

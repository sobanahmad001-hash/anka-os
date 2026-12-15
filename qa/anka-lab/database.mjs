import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto'
import {baseSql, suiteNames, suiteSql} from '../../tests/sphere-portfolio.mjs'

const read = file => readFileSync(new URL(file,import.meta.url),'utf8')
const [stubs, checks] = read('../../tests/sphere-prepare.sql').split('-- LAB FIXTURE END')
if(!checks) throw Error('Missing sandbox fixture boundary')
export const scenario = stubs + '\n' + read('scenario.sql')
// Older migrations include literal v4 IDs for protected production pages.
// Preserve matching behavior without embedding these IDs in trial databases or artifacts.
const aliases=new Map()
const anonymize=sql=>sql.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,id=>{
  if(!aliases.has(id))aliases.set(id,'bee00000-0000-4000-8000-'+String(aliases.size+1).padStart(12,'0'))
  return aliases.get(id)
})
export const bootstrap=baseSql.map(anonymize)
export const tests = suiteNames.map(name => ({name, statements:suiteSql(name).map(anonymize)}))
export async function start() {
  // No dataDir, DB connection string, production schemas or external extensions.
  return PGlite.create({extensions:{pgcrypto}})
}

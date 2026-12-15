import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto'
import {baseSql, suiteNames, suiteSql} from '../../tests/sphere-portfolio.mjs'

const read = file => readFileSync(new URL(file,import.meta.url),'utf8')
const [stubs, checks] = read('../../tests/sphere-prepare.sql').split('-- LAB FIXTURE END')
if(!checks) throw Error('Missing sandbox fixture boundary')
export const scenario = stubs + '\n' + read('scenario.sql')
export const bootstrap = baseSql
export const tests = suiteNames.map(name => ({name, statements:suiteSql(name)}))
export async function start() {
  // No dataDir, DB connection string, production schemas or external extensions.
  return PGlite.create({extensions:{pgcrypto}})
}

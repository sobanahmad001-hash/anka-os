import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('Sales queue and counts share task record_id scope across both views',()=>{
 const source=readFileSync(new URL('../apps/SalesOnlyWorkspace.jsx',import.meta.url),'utf8')
 const queries=source.split('\n').filter(line=>line.includes("from('sales_tasks')")&&line.includes('contact:sales_records'))
 const board=readFileSync(new URL('../apps/SalesWorkBoard.jsx',import.meta.url),'utf8')
 const migration=readFileSync(new URL('../../supabase/migrations/20261215170101_sales_commitments.sql',import.meta.url),'utf8')
 assert.match(board,/rpc\('sales_work_board',\{org\}\)/)
 assert.match(migration,/where t.record_id=r.id and t.completed_at is null/)
 assert.match(migration,/r.organization_id=org and r.kind='contact' and not r.archived and \(manager or r.owner_id=actor\)/)
 assert.match(board,/rows.filter\(test\).length/)
 assert.match(source,/from\('sales_tasks'\).*eq\('record_id',selected.id\)/)
 for(const query of queries)assert.match(query,/contact:sales_records!record_id!inner\(/)
 assert.doesNotMatch(source,/contact:sales_records!inner\(/)
})

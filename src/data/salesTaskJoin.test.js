import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('Sales task queries select the record_id relationship for lists and counts',()=>{
 const source=readFileSync(new URL('../apps/SalesOnlyWorkspace.jsx',import.meta.url),'utf8')
 const queries=source.split('\n').filter(line=>line.includes("from('sales_tasks')")&&line.includes('contact:sales_records'))
 assert.ok(queries.some(line=>line.includes('head:true')))
 assert.ok(queries.some(line=>line.includes('id,title,due_at')))
 for(const query of queries)assert.match(query,/contact:sales_records!record_id!inner\(/)
 assert.doesNotMatch(source,/contact:sales_records!inner\(/)
})

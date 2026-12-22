import test from 'node:test'
import assert from 'node:assert/strict'
import {summary,groups,open,sources} from './inbound.mjs'
test('exclude spam and distinguish revenue from pipeline',()=>{
 const rows=[{stage:'Won',amount:100,minutes:4},{stage:'Proposal',amount:50,minutes:6},{stage:'Spam',amount:300},{stage:'Lost',amount:30},{stage:'New'}]
 const a=summary(rows)
 assert.deepEqual([a.total,a.won,a.revenue,a.pipeline,a.waiting,a.response],[4,1,100,50,1,5])
 assert.equal(open('Nurturing'),true)
 assert.equal(open('Lost'),false)
})
test('grouping cannot collide with object properties',()=>{
 assert.equal(groups([{name:'__proto__'},{name:'__proto__'}],r=>r.name)[0][1].total,2)
 assert.equal(summary([]).response,null)
 assert.ok(sources.includes('WhatsApp'))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {forecast,territories,rate,withDeadline,reviewDelayed} from './salesManagerOps.js'

test('qualified pipeline stays separated by business and currency, with no invented weights',()=>{
 const a={state:'open',currency:'USD',amount:'100',due:'2026-12-10'}
 const rows=forecast([{name:'A',deals:[a,{...a,state:'won'},{...a,state:'lost'},{...a,currency:'GBP',amount:null}]},{name:'B',deals:[a]}],Date.parse('2026-12-11'))
 assert.deepEqual(rows.map(r=>[r.name,r.currency,r.open,r.won,r.risk,r.unpriced]),[['A','USD',100,100,1,0],['A','GBP',0,0,1,1],['B','USD',100,0,1,0]])
 assert.deepEqual(forecast([]),[])
})
test('territory review compares active coverage within state and sector',()=>{
 const a={city:'Austin ',sector:'HVAC',region:'TX',enabled:true}
 assert.deepEqual(territories([a,{...a,city:'austin'},{...a,enabled:false},{...a,region:'MN'},{}]),[true,true,false,false,false])
 assert.equal(rate(0,0),'—')
 assert.equal(rate(2,4),'50%')
})
test('a stalled poll aborts, then the next one can succeed',async()=>{
 let signal
 await assert.rejects(withDeadline(s=>{signal=s;return new Promise(()=>{})},8),/timeout/)
 assert.equal(signal.aborted,true)
 assert.equal(await withDeadline(async()=>7,50),7)
})
test('only unfinished reviews show delays',()=>{
 const row={at:'2026-12-10',state:'waiting'}
 assert.equal(reviewDelayed(row,Date.parse('2026-12-11')),true)
 assert.equal(reviewDelayed({...row,state:'text'},Date.parse('2026-12-11')),false)
})

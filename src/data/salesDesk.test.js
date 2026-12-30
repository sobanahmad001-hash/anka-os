import test from 'node:test'
import assert from 'node:assert/strict'
import {navigation,exceptions,revenueByCurrency,leadRows,canWorkDeal} from './salesDesk.js'

test('one agent menu follows business permissions, manager controls stay separate',()=>{
 const keys=(manager,businesses)=>navigation(manager,businesses).map(([id])=>id)
 const base=['today','communications','leads','contacts','calendar','profile']
 assert.deepEqual(keys(false,[]),base)
 assert.deepEqual(keys(false,[{rights:['discovery']}]),base)
 assert.deepEqual(keys(false,[{rights:['discovery','pricing']}]),[...base.slice(0,4),'deals','calendar','profile'])
 assert.ok(keys(true,[]).includes('team'))
 assert.ok(keys(true,[]).includes('profile'))
 assert.equal(canWorkDeal({rights:['discovery','pricing']},{owner:'other'},'rep'),false)
})
test('manager sees a single priority per task and only escalates after checking activity',()=>{
 const now=Date.parse('2026-12-20T10:00Z')
 const t={category:'promise',due_at:'2026-12-20T09:00Z',id:'one',title:'Call'}
 const row={id:'a',name:'Customer',owner_id:'r',last_touch:'2026-12-20T09:40Z',tasks:[t,t],reply:'2026-12-20T09:05Z'}
 const e=exceptions([row,{...row,id:'b',tasks:[{...t,id:'two'}],last_touch:null,reply:null}],now)
 assert.deepEqual(e.map(x=>x.type),['Promise due','Review history','Reply waiting'])
 assert.equal(e[2].minutes,55)
 assert.deepEqual(leadRows([row,{id:'b',tasks:[],owner_id:'r'},{id:'c',owner_id:'other',tasks:[]}],'r').map(x=>x.id),['b'])
})
test('a linked deal counts once, separates currencies and excludes unqualified records',()=>{
 const won={id:'1',state:'won',amount:'10.10',currency:'USD',qualified:true}
 assert.deepEqual(revenueByCurrency([won,won,{...won,id:'2',currency:'GBP',state:'open'},
  {...won,id:'3',qualified:false},{...won,id:'4',state:'lost'}]),[
  {currency:'USD',won:1010,open:0},{currency:'GBP',won:0,open:1010}])
})

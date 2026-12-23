import test from 'node:test'
import assert from 'node:assert/strict'
import {queueItems,eligibleCalls} from './salesWork.js'
import {leadRows} from './salesDesk.js'
import {focusRows,nextInList} from './salesFocus.js'
import {batchItems,selectionLimit} from './salesInactive.js'
const now=Date.parse('2026-12-23T14:00Z')
const a={id:'a',owner_id:'rep',name:'A',tasks:[],meetings:[],details:{phone:'5550101'},updated_at:'v1'}
const b={...a,id:'b',name:'B',inactive:{event:'e1',reason:'No response'}}
const rows=[a,b]
test('inactive records leave active surfaces for both roles without changing history',()=>{
 for(const manager of [true,false]){
  const q=queueItems(rows,now,'rep',manager)
  assert.deepEqual(q.map(r=>r.id),['a'])
  assert.deepEqual(eligibleCalls(q,now,'rep').map(r=>r.id),['a'])
  for(const list of ['today','all','new']){
   assert.deepEqual(focusRows({rows},{list},now,'rep',manager).map(r=>r.id),['a'])
   assert.equal(nextInList({rows},{list},now,'rep',manager,'a'),undefined)
  }
 }
 assert.deepEqual(leadRows(rows,'rep'),[a])
 assert.equal(rows.length,2)
 assert.equal(leadRows([{...b,inactive:null}],'rep').length,1)
})
test('attempt count and age never inactivate anyone',()=>{
 const board={rows:[a],metrics:{a:{attempts:99,touched:'2025-01-01'}}}
 assert.equal(focusRows(board,{list:'all'},now,'rep',false).length,1)
})
test('requests bind selection to visible owner, version and inactive event',()=>{
 assert.deepEqual(batchItems([b]),[{id:'b',owner:'rep',updated:'v1',event:'e1'}])
 assert.throws(()=>batchItems([]))
 assert.throws(()=>batchItems([a,a]))
 assert.throws(()=>batchItems(Array.from({length:selectionLimit+1},(_,id)=>({...a,id:String(id)}))))
})

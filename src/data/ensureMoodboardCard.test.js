import test from 'node:test'
import assert from 'node:assert/strict'
import {ensureMoodboardCard} from './ensureMoodboardCard.js'

function fixture(){
  let rows=[],calls=0,lost=false
  const values=new Map(),filters=[]
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)}
  const query={select(){return this},eq(key,value){filters.push([key,value]);return this},then(resolve){return Promise.resolve({data:rows,error:null}).then(resolve)}}
  const client={from:()=>query,functions:{invoke:async(_name,{body})=>{calls++;rows=[{deliverable_id:body.deliverableId,work_item_id:'saved'}];return {error:lost?Error('Response lost'):null}}}}
  return {client,storage,project:{id:'project',organization_id:'org'},service:{id:'service'},workstream:'stream',calls:()=>calls,rows:()=>rows,filters,lose:()=>{lost=true}}
}
test('response loss after card commit recovers the same card; reopen and retry never submit again',async()=>{
  const f=fixture();f.lose()
  const first=await ensureMoodboardCard(f)
  assert.deepEqual(await ensureMoodboardCard(f),first)
  assert.equal(f.calls(),1)
  assert.equal(f.rows().length,1)
  assert.ok(f.filters.some(([key,value])=>key==='project_id'&&value==='project'))
  assert.ok(f.filters.some(([key,value])=>key==='organization_id'&&value==='org'))
})
test('unavailable recovery storage prevents initial creation',async()=>{
  const f=fixture();f.storage.setItem=()=>{throw Error('Storage unavailable')}
  await assert.rejects(ensureMoodboardCard(f),/Storage unavailable/)
  assert.equal(f.calls(),0)
})

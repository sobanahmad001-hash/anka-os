import test from 'node:test'
import assert from 'node:assert/strict'
import {companyOverview,readCompany,handoffRows} from './companyOverview.js'
const at='2026-12-22T10:00:00Z',old='2026-12-22T09:40:00Z'
const base={at,connectors:{hrm:at,diversify:at},people:[],links:[],work:[]}
test('a heartbeat does not establish a pairing',()=>{
 const result=companyOverview(base)
 assert.equal(result.hr.online,true);assert.equal(result.hr.linked,0);assert.deepEqual(result.tasks,[])
 assert.throws(()=>companyOverview({}))
})
test('stale records and orphan tasks do not imply availability or release',()=>{
 const shared={observed:old,remote:'private',state:{status:'active'},target:'u'}
 const view=companyOverview({...base,people:[{uid:'u',person:'private',availability:'available'}],links:[
  {...shared,source:'hrm',kind:'account'},{...shared,source:'diversify',kind:'task'}]})
 assert.equal(view.hr.current,0);assert.equal(view.coverage.available,0)
 assert.equal(view.tasks[0].fresh,false);assert.doesNotMatch(JSON.stringify(view),/private/)
})
test('only an explicit read operation, with missing permission and cancellation handled',async()=>{
 const client={rpc(name,args){assert.equal(name,'anka_people');assert.deepEqual(args,{p_org:'o',op:'read'})
 return {abortSignal:async()=>({data:base})}}}
 assert.equal((await readCompany(client,'o',new AbortController().signal)).engineering.online,true)
 await assert.rejects(readCompany(client,'o',AbortSignal.abort()))
 await assert.rejects(readCompany({rpc:()=>({abortSignal:()=>({error:true})})},'o',new AbortController().signal))
})
test('one summary per won deal with distinct acceptance states',()=>{
 const rows=handoffRows([{state:'lost'},{state:'won'},{state:'won',handed:true},{state:'won',accepted:true}])
 assert.deepEqual(rows.map(d=>d.state),['Confirm destination','Awaiting acceptance','Accepted'])
})

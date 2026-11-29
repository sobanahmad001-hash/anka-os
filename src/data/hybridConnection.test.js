import test from 'node:test'
import assert from 'node:assert/strict'
import {changeConnectionProject} from './hybridConnection.js'
const old={client_id:'client',organization_id:'org',project_id:'anka',can_save:true}
const projects=[{id:'anka',organization_id:'org'},{id:'raahban',organization_id:'org'}]
test('atomic project replacement is confirmed by persisted read',async()=>{
  const calls=[]
  const saved={...old,project_id:'raahban',can_save:false}
  const client={rpc:async(name,args)=>{calls.push([name,args]);return name==='list_hybrid_oauth_grants'?{data:[saved]}:{error:null}}}
  assert.deepEqual(await changeConnectionProject(client,old,projects,'raahban',false),[saved])
  assert.deepEqual(calls,[['set_hybrid_oauth_grant',{p_client:'client',p_org:'org',p_project:'raahban',p_save:false,p_revoke:false}],['list_hybrid_oauth_grants',undefined]])
  assert.equal(old.project_id,'anka')
})
test('unavailable project never invokes RPC',async()=>{
  let calls=0
  await assert.rejects(changeConnectionProject({rpc:async()=>{calls++}},old,projects,'foreign',true),/available project/)
  assert.equal(calls,0)
})
test('failed save does not revoke or optimistically change the old grant',async()=>{
  const calls=[]
  await assert.rejects(changeConnectionProject({rpc:async(name,args)=>{calls.push([name,args]);return {error:{message:'denied'}}}},old,projects,'raahban',true),/Could not confirm/)
  assert.equal(calls.length,1);assert.equal(calls[0][1].p_revoke,false);assert.equal(old.project_id,'anka')
})
test('response loss during confirmation does not report success or undo a committed change',async()=>{
  const calls=[]
  await assert.rejects(changeConnectionProject({rpc:async name=>{calls.push(name);return name==='list_hybrid_oauth_grants'?{error:{message:'offline'}}:{error:null}}},old,projects,'raahban',true),/saved, but confirmation/)
  assert.deepEqual(calls,['set_hybrid_oauth_grant','list_hybrid_oauth_grants'])
})
test('concurrent persisted selection does not produce a false success',async()=>{
  await assert.rejects(changeConnectionProject({rpc:async name=>name==='list_hybrid_oauth_grants'?{data:[old]}:{error:null}},old,projects,'raahban',true),/saved connection changed/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {projectChatRecovery} from './projectChatRecovery.js'
test('unsent channel drafts and pending requests remain isolated across users and projects',()=>{
 const entries=new Map(),storage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)}
 const scope={organizationId:'org',projectId:'project',channel:'website'}
 const original=projectChatRecovery(storage,'owner',scope)
 original.write({text:'Original edit',request:{id:'same-request',body:'Original edit',type:'message'}})
 for(const [actor,other] of [['other',scope],['owner',{...scope,projectId:'other'}],['owner',{...scope,channel:'marketing'}]]){
  const isolated=projectChatRecovery(storage,actor,other)
  assert.deepEqual(isolated.read(),{text:'',request:null})
  isolated.write({text:'Different draft',request:null})
 }
 const reopened=projectChatRecovery(storage,'owner',scope)
 assert.equal(reopened.read().request.id,'same-request')
 original.clear()
 assert.equal(projectChatRecovery(storage,'owner',{...scope,channel:'marketing'}).read().text,'Different draft')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createCreativeConversationRepository,creativeScopeKey,creativePromptContent} from './marketingCreativeWorkspace.js'
import {creativeBriefForContext} from './designCreativeBriefs.js'
const scope={organizationId:'org',projectId:'project',engagementId:'eng',serviceId:'service',actorId:'actor'}
test('conversation reads fail closed on project, service and mode substitution',async()=>{
 for(const change of [{project_id:'foreign'},{organization_id:'foreign'},{engagement_id:'foreign'},{service_id:'foreign'},{mode:'video'}]){
  const row={organization_id:'org',project_id:'project',engagement_id:'eng',service_id:'service',mode:'image',...change}
  const repo=createCreativeConversationRepository({rpc:()=>Promise.resolve({data:[row]})})
  await assert.rejects(repo.list(scope,'image'),/scope changed/)
 }
 assert.notEqual(creativeScopeKey(scope),creativeScopeKey({...scope,actorId:'other'}))
})
test('exact handoff and request identity are sent unchanged; abort cannot return a stale row',async()=>{
 const calls=[],controller=new AbortController(),repo=createCreativeConversationRepository({rpc:(name,args)=>{calls.push({name,args});return {abortSignal:()=>{controller.abort();return Promise.resolve({data:{id:'one'}})}}}})
 const input={id:'request',mode:'video',title:'Motion',source:{job_id:'job',operation_key:'op',output_id:'output',checksum:'a'.repeat(64)}}
 await assert.rejects(repo.create(scope,input,controller.signal),{name:'AbortError'})
 assert.equal(calls[0].args.p_request,input.id);assert.deepEqual(calls[0].args.p_source,input.source)
})
test('creative conversations cannot displace the canonical service brief',()=>{
 const root={id:'original',visibility:'official',organization_id:'org',engagement_id:'eng',engagement_service_id:'service'}
 assert.equal(creativeBriefForContext([root,{...root,id:'creative',marketing_conversation_id:'conversation'}],'org','eng','service').id,'original')
 assert.equal(creativeBriefForContext([{...root,marketing_conversation_id:'conversation'}],'org','eng','service'),null)
})
test('internal prompt retains supplied wording without inventing project facts',()=>{
 const content=creativePromptContent('A quiet interior. No logos.','image','Interior')
 assert.equal(content.instructions,'A quiet interior. No logos.');assert.deepEqual(content.requested_outputs,['One still image'])
 assert.throws(()=>creativePromptContent('','image','Title'));assert.throws(()=>creativePromptContent('x','draw','Title'))
})

test('create verifies the returned exact request, actor and project before accepting its brief',async()=>{
 const input={id:'request',mode:'image',title:'A visual'}
 const row={id:'request',organization_id:'org',project_id:'project',engagement_id:'eng',service_id:'service',actor_id:'actor',mode:'image',brief_id:'brief'}
 for(const delta of [{id:'wrong'},{actor_id:'other'},{project_id:'other'},{brief_id:null}]){
  const repo=createCreativeConversationRepository({rpc:()=>Promise.resolve({data:{...row,...delta}})})
  await assert.rejects(repo.create(scope,input),/scope changed/)
 }
 const repo=createCreativeConversationRepository({rpc:()=>Promise.resolve({data:row})})
 assert.deepEqual(await repo.create(scope,input),row)
})

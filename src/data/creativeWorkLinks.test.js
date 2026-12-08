import test from 'node:test'
import assert from 'node:assert/strict'
import {createCreativeWorkRepository,creativeAssetsHref,creativeSourceKey} from './creativeWorkLinks.js'
const scope={organizationId:'org',projectId:'project',engagementId:'eng'}
const source={kind:'original',job_id:'job',output_id:'one:0',checksum:'a'.repeat(64)}
const input={requestId:'request',targetKind:'project_task',targetId:'post',source}
const row={id:'request',organization_id:'org',project_id:'project',engagement_id:'eng',target_kind:'project_task',target_id:'post',source_key:creativeSourceKey(source),source}
test('exact link identity and post remain unchanged on retry; foreign receipts fail closed',async()=>{
 const calls=[];const repo=createCreativeWorkRepository({rpc:(name,args)=>{calls.push(args);return Promise.resolve({data:row})}})
 assert.deepEqual(await repo.link(scope,input),row);assert.deepEqual(await repo.link(scope,input),row);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].p_target_id,'post');assert.equal('due_date' in calls[0],false)
 for(const delta of [{project_id:'foreign'},{target_id:'other'},{source:{...source,checksum:'b'.repeat(64)}},{engagement_id:'foreign'}])await assert.rejects(createCreativeWorkRepository({rpc:()=>Promise.resolve({data:{...row,...delta}})}).link(scope,input),/receipt changed/)
})
test('calendar links preserve exact composition/original and service context without creating records',()=>{
 const href=creativeAssetsHref('project',source,'service');const params=new URL(href,'https://test.invalid').searchParams
 assert.equal(params.get('creativeSource'),'original:job:one:0');assert.equal(params.get('creativeService'),'service');assert.equal(params.get('designBranch'),'marketing')
 assert.match(creativeAssetsHref('project',{kind:'composition',id:'version'}),/composition%3Aversion/)
 assert.throws(()=>creativeSourceKey({...source,checksum:'changed'}))
})
test('aborted project read cannot return links from an earlier scope',async()=>{
 const controller=new AbortController();const repo=createCreativeWorkRepository({rpc:()=>({abortSignal(){controller.abort();return Promise.resolve({data:[row]})}})})
 await assert.rejects(repo.links(scope,controller.signal),{name:'AbortError'})
})

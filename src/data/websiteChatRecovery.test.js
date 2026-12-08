import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import * as channels from './projectChatChannels.js'

const scope={organizationId:'org',projectId:'project',channel:'website'}
const original={id:'original-user-request',role:'user'}
const answer={organization_id:'org',project_id:'project',channel:'website',role:'assistant',id:'existing-reply',evidence:{action:'ai_reply',request_id:original.id}}
function makeRepository(data=answer){
 const calls=[]
 const client={rpc(name,args){calls.push({name,args});return Promise.resolve({data})}}
 const source=readFileSync(new URL('./projectSharedChatRepository.js',import.meta.url),'utf8')
 const {code}=transformSync(source,{format:'cjs'})
 const mod={exports:{}}
 new Function('require','module','exports',code)(name=>name.includes('supabase')?{supabase:client}:channels,mod,mod.exports)
 return {repo:mod.exports.createProjectSharedChatRepository(client),calls}
}
test('signed-in cross-tab recovery uses only the saved reply RPC, with the original identity on retry',async()=>{
 const {repo,calls}=makeRepository()
 assert.equal((await repo.recoverReply(scope,original)).id,answer.id)
 assert.equal((await repo.recoverReply(scope,original)).id,answer.id)
 assert.deepEqual(calls,Array(2).fill({name:'finish_project_shared_ai',args:{p_org:'org',p_project:'project',p_channel:'website',p_request:original.id}}))
})
test('rejects another channel or an unexpected recovered reply',async()=>{
 const {repo,calls}=makeRepository({...answer,evidence:{action:'ai_reply',request_id:'other'}})
 await assert.rejects(repo.recoverReply({...scope,channel:'marketing'},original))
 assert.equal(calls.length,0)
 await assert.rejects(repo.recoverReply(scope,original),/did not match/)
 await assert.rejects(makeRepository({...answer,project_id:'other'}).repo.recoverReply(scope,original),/selected project channel/)
})

test('Branding recovers the original durable message without invoking a provider',async()=>{
 const {repo,calls}=makeRepository({...answer,channel:'branding'})
 assert.equal((await repo.recoverReply({...scope,channel:'branding'},original)).id,answer.id)
 assert.deepEqual(calls.map(c=>c.name),['finish_project_shared_ai'])
})

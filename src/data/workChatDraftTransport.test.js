import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorkChatDraftTransport,canonicalDraftCommand} from './workChatDraftTransport.js'
test('browser transport binds original scope, strips extra arguments and retains identical retry hash',async()=>{
 const calls=[],auth={getSession:async()=>({data:{session:{access_token:'synthetic-session'}}})}
 const adapter=createWorkChatDraftTransport({origin:'https://broker.example.test',auth,fetcher:async(url,options)=>{calls.push({url:String(url),options});return {ok:true,json:async()=>({saved:true})}}})
 const proposal={organization_id:'org',project_id:'project',card_kind:'engagement_work_item',card_id:'card',request_id:'original',expected_version:'a'.repeat(64),title:'Title',blocks:'<p>Édit</p>',change_summary:'Exact edit',receiver_url:'https://untrusted.example.test'}
 await adapter.save(proposal);await adapter.save(proposal)
 const first=JSON.parse(calls[0].options.body)
 assert.deepEqual(first,JSON.parse(calls[1].options.body))
 assert.equal(first.scope.project_id,'project');assert.equal(first.command.request_id,'original')
 assert.equal(first.receiver_url,undefined);assert.equal(first.command.receiver_url,undefined)
 assert.equal(calls[0].url,'https://broker.example.test/work-chat/draft')
 assert.equal(calls[0].options.credentials,'omit');assert.equal(calls[0].options.redirect,'error')
 assert.match(first.approved_command_sha256,/^[0-9a-f]{64}$/)
 assert.equal(canonicalDraftCommand({z:'É',a:{b:1,a:2}}),'{"a":{"a":2,"b":1},"z":"É"}')
})
test('aborted scope or missing sign-in makes no browser request',async()=>{
 let calls=0
 const controller=new AbortController();controller.abort()
 const adapter=createWorkChatDraftTransport({origin:'https://broker.example.test',auth:{getSession:async()=>({data:{session:null}})},signal:controller.signal,fetcher:async()=>{calls++}})
 await assert.rejects(adapter.read({}),/abort/i);assert.equal(calls,0)
 assert.throws(()=>createWorkChatDraftTransport({origin:'http://untrusted.example.test',auth:{}}),/HTTPS/)
})

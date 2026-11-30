import test from 'node:test'
import assert from 'node:assert/strict'
import {createProjectSharedAi,parseSharedDraftProposal} from './projectSharedAi.js'
test('shared AI recovery reuses original execution and rejects wrong channel before provider dispatch',async()=>{
 const scope={organizationId:'org',projectId:'project',channel:'website'},request={id:'request',body:'Edit paragraph',modelId:'model',input:{blocks:'original'}}
 const calls=[];let dispatches=0,settled=false,lose=true,foreign=false
 const client={rpc(name,args){calls.push({name,args});return {abortSignal:async()=>({data:name==='prepare_project_shared_ai'?{organization_id:'org',project_id:foreign?'other':'project',channel:'website',request_id:'request',message_id:'message',dispatch_request_id:'dispatch',model_configuration_id:'model'}:{organization_id:'org',project_id:'project',channel:'website',evidence:{action:'ai_reply',request_id:'request'},body:'answer'}})}},functions:{invoke:async(name,{body})=>{
  assert.equal(name,'context-chat-runner');assert.equal(body.message_id,'message');assert.equal(body.dispatch_request_id,'dispatch');assert.equal(body.include_canonical_context,false)
  if(!settled){dispatches++;settled=true}if(lose){lose=false;throw Error('response lost')}return {data:{status:'completed'}}
 }}}
 const execute=createProjectSharedAi(client)
 await assert.rejects(execute(scope,request),/response lost/)
 const answer=await execute(scope,request);assert.equal(answer.body,'answer');assert.equal(dispatches,1)
 assert.deepEqual(calls[0].args,calls[1].args)
 foreign=true;await assert.rejects(execute(scope,request),/scope mismatch/);assert.equal(dispatches,1)
})
test('model output remains an unapproved proposal and must match its exact snapshot',()=>{
 const input={card_id:'card',expected_version:'hash',blocks:'old'}
 const answer={body:'{"blocks":"new","summary":"Change copy"}',evidence:{input:{blocks:'old',expected_version:'hash',card_id:'card'}}}
 assert.deepEqual(parseSharedDraftProposal(answer,input),{blocks:'new',summary:'Change copy'})
 assert.throws(()=>parseSharedDraftProposal(answer,{...input,expected_version:'later'}),/different draft/)
 assert.throws(()=>parseSharedDraftProposal({...answer,body:'{"blocks":"new","summary":"change","publish":true}'},input),/no valid draft proposal/)
 assert.deepEqual(parseSharedDraftProposal({...answer,body:'{"find":"old","replace":"reviewed","summary":"Update copy"}'},input),{blocks:'reviewed',summary:'Update copy'})
 assert.throws(()=>parseSharedDraftProposal({...answer,body:'{"find":"missing","replace":"reviewed","summary":"Update copy"}'},input),/exactly one original/)
})

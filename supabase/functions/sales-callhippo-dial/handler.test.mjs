import test from 'node:test'
import assert from 'node:assert/strict'
import {createDialHandler} from './handler.js'

const org='10000000-0000-4000-8000-000000000001'
const actor='20000000-0000-4000-8000-000000000001'
const contact='30000000-0000-4000-8000-000000000001'
const requestId='40000000-0000-4000-8000-000000000001'
const attemptId='50000000-0000-4000-8000-000000000001'
const environment={
 CALLHIPPO_ORGANIZATION_ID:org,CALLHIPPO_CALLING_ENABLED:'true',
 CALLHIPPO_EMBED_CONFIGURATION_ID:'fixture-verified-contract',CALLHIPPO_API_TOKEN:'fixture-provider-token',
 SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-service-key',
}
const payload={organization_id:org,contact_id:contact,request_id:requestId}
const request=(body=payload)=>new Request('https://fixture.invalid/dial',{method:'POST',headers:{authorization:'Bearer fixture-user-token','Content-Type':'application/json'},body:JSON.stringify(body)})
function harness(overrides={}){
 const rpcCalls=[],providerCalls=[]
 let claimed=false,state='dispatching',callSid=null
 const client={auth:{getUser:async()=>({data:{user:{id:actor}}})},rpc:async(name,args)=>{
  rpcCalls.push([name,args])
  if(name==='sales_callhippo_claim'){
   const dispatch=!claimed;claimed=true
   return {data:{should_dispatch:dispatch,attempt_id:attemptId,state,call_sid:callSid,to_number:'+12025550101',from_number:'+12025550199',agent_id:'provider-1'}}
  }
  assert.equal(name,'sales_callhippo_settle')
  state=args.result_state;callSid=args.call_sid||callSid
  return {data:{attempt_id:attemptId,state,call_sid:callSid}}
 }}
 if(overrides.auth)client.auth=overrides.auth
 if(overrides.rpc)client.rpc=async(name,args)=>{rpcCalls.push([name,args]);return overrides.rpc(name,args)}
 const fetchImpl=async(url,options)=>{
  providerCalls.push([url,options])
  return overrides.fetch?overrides.fetch(url,options):Response.json({success:true,data:{callSid:'fixture-provider-sid',status:'initiated'}})
 }
 const handler=createDialHandler({env:key=>({...environment,...overrides.env})[key],createClient:()=>client,fetchImpl})
 return {handler,rpcCalls,providerCalls}
}
test('default-off configuration cannot reserve or dispatch a call',async()=>{
 const h=harness({env:{CALLHIPPO_CALLING_ENABLED:undefined}})
 assert.equal((await h.handler(request())).status,503)
 assert.equal(h.rpcCalls.length,0);assert.equal(h.providerCalls.length,0)
})
test('both supported embed configuration and organization binding are required',async()=>{
 const missing=harness({env:{CALLHIPPO_EMBED_CONFIGURATION_ID:''}})
 assert.equal((await missing.handler(request())).status,503)
 const other=harness()
 assert.equal((await other.handler(request({...payload,organization_id:'10000000-0000-4000-8000-000000000002'}))).status,403)
 assert.equal(missing.providerCalls.length+other.providerCalls.length,0)
})
test('browser cannot supply provider numbers, keys or agent identities',async()=>{
 const h=harness()
 const result=await h.handler(request({...payload,toNumber:'+12025550133',agentId:'another-agent',apiToken:'injected'}))
 assert.equal(result.status,400);assert.equal(h.rpcCalls.length,0);assert.equal(h.providerCalls.length,0)
})
test('invalid authentication never reaches the reservation',async()=>{
 const h=harness({auth:{getUser:async()=>({data:{user:null},error:{message:'expired'}})}})
 assert.equal((await h.handler(request())).status,401)
 assert.equal(h.rpcCalls.length,0);assert.equal(h.providerCalls.length,0)
})
test('failed database authorization never reaches the provider',async()=>{
 const h=harness({rpc:async()=>({error:{message:'other contact'}})})
 assert.equal((await h.handler(request())).status,409);assert.equal(h.providerCalls.length,0)
})
test('documented provider request uses only server-derived numbers and agent, and hides credentials',async()=>{
 const h=harness()
 const result=await h.handler(request()),body=await result.json()
 assert.equal(result.status,200);assert.equal(body.state,'initiated')
 assert.equal(h.providerCalls.length,1)
 const [url,options]=h.providerCalls[0]
 assert.equal(url,'https://web.callhippo.com/v1/call')
 assert.equal(options.method,'POST');assert.equal(options.redirect,'error')
 assert.equal(options.headers.apiToken,'fixture-provider-token')
 assert.deepEqual(JSON.parse(options.body),{toNumber:'+12025550101',fromNumber:'+12025550199',agentId:'provider-1'})
 assert.equal(h.rpcCalls[0][1].actor,actor)
 assert.equal(h.rpcCalls[0][1].request_id,requestId)
 assert.doesNotMatch(JSON.stringify(body),/fixture-provider-token|fixture-service-key|from_number|agent_id/)
})
test('same stable request replay returns the attempt without a second provider POST',async()=>{
 const h=harness()
 const first=await (await h.handler(request())).json()
 const second=await (await h.handler(request())).json()
 assert.deepEqual(second,first);assert.equal(h.providerCalls.length,1)
})
test('timeout becomes uncertain and cannot auto-dispatch on retry',async()=>{
 const h=harness({fetch:async()=>{throw new DOMException('timeout','TimeoutError')}})
 const first=await h.handler(request()),body=await first.json()
 assert.equal(first.status,202);assert.equal(body.state,'uncertain')
 const replay=await (await h.handler(request())).json()
 assert.equal(replay.state,'uncertain');assert.equal(h.providerCalls.length,1)
 assert.equal(h.rpcCalls.at(-2)[1].result_state,'uncertain')
})
test('unknown provider responses remain uncertain and never leak provider error contents',async()=>{
 const h=harness({fetch:async()=>new Response('fixture-provider-token upstream internal body',{status:500})})
 const result=await h.handler(request()),body=await result.json()
 assert.equal(result.status,202);assert.equal(body.state,'uncertain')
 assert.doesNotMatch(JSON.stringify(body),/upstream|fixture-provider-token/)
 assert.equal(h.providerCalls.length,1)
})
test('accepted call with database settlement failure is reported as uncertain without redispatch',async()=>{
 let claimed=false
 const h=harness({rpc:async(name)=>{
  if(name==='sales_callhippo_claim'){
   const dispatch=!claimed;claimed=true
   return {data:{attempt_id:attemptId,should_dispatch:dispatch,state:'dispatching',to_number:'+12025550101',from_number:'+12025550199',agent_id:'provider-1'}}
  }
  return {error:{message:'unavailable'}}
 }})
 const body=await (await h.handler(request())).json()
 assert.equal(body.state,'uncertain');assert.equal(body.call_sid,'fixture-provider-sid')
 await h.handler(request())
 assert.equal(h.providerCalls.length,1)
})
test('API response preserves a terminal state already reconciled by the webhook',async()=>{
 const h=harness({rpc:async(name)=>name==='sales_callhippo_claim'?{data:{attempt_id:attemptId,should_dispatch:true,state:'dispatching',to_number:'+12025550101',from_number:'+12025550199',agent_id:'provider-1'}}:{data:{attempt_id:attemptId,state:'completed',call_sid:'fixture-provider-sid'}}})
 assert.equal((await (await h.handler(request())).json()).state,'completed')
 assert.equal(h.providerCalls.length,1)
})

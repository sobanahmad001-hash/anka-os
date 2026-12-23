import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inbound,salesNumber,setup} from '../../supabase/functions/sales-voice/inbound.js'

const id='00000000-0000-4000-8000-000000000001',claim='00000000-0000-4000-8000-000000000002'
const app='111',url='https://example.test'
function fixture(){
 const commands=[],ops=[]
 const api=async(path,p)=>{commands.push({path,...p});return {call_session_id:'browser',call_control_id:'browser-leg'}}
 const store=async(op,data)=>{
  ops.push([op,data])
  return {id,control:'caller',greeting:op==='tick'}
 }
 return {commands,ops,router:inbound({app,from:salesNumber,url,store,api,wait:()=>Promise.resolve()})}
}
const call={call_control_id:'caller',call_session_id:'session',connection_id:app,direction:'incoming',to:salesNumber}
test('only a matching inbound number and application can start a route',async()=>{
 const {commands,router}=fixture()
 for(const other of [{direction:'outgoing'},{to:'+12025550100'},{connection_id:'222'},{client_state:btoa(id+':agent')}]){
  await router.event('call.initiated',{...call,...other})
 }
 assert.equal(commands.length,0)
 await router.event('call.initiated',call)
 assert.equal(commands[0].path,'calls/caller/actions/answer')
 assert(!commands.some(c=>c.path.endsWith('record_start')))
})
test('voicemail recording requires a completed dedicated prompt',async()=>{
 const {commands,router}=fixture()
 const payload={...call,client_state:btoa('voicemail:'+id)}
 await router.event('call.speak.ended',call)
 await router.event('call.speak.ended',{...payload,status:'call_hangup'})
 assert.equal(commands.length,0)
 await router.event('call.speak.ended',{...payload,status:'completed'})
 assert.equal(commands[0].path,'calls/caller/actions/record_start')
 assert(commands[0].play_beep)
 assert.equal(commands[0].max_length,60)
 assert.equal(commands[0].recording_track,'inbound')
})
test('pickup only connects the claimed browser endpoint, never a PSTN destination',async()=>{
 const {commands,router}=fixture()
 const ctx={claim,id}
 await router.reserve(ctx,'user@another.host')
 assert.equal(commands.length,0)
 const result=await router.reserve(ctx,'gencred01')
 assert.equal(result.session,'browser')
 assert.match(result.pair,/^[a-f0-9-]{36}$/)
 const dial=commands.find(c=>c.path==='calls')
 assert.equal(dial.to,'sip:gencred01@sip.telnyx.com')
 assert.deepEqual(dial.custom_headers,[{name:'X-Anka-Pair',value:result.pair}])
 assert.equal(dial.link_to,'caller')
 assert(dial.prevent_double_bridge)
 assert.equal(dial.record,undefined)
})
test('setup is read-only unless authorized, scoped, and does not replace another route',async()=>{
 const n={id:'123',phone_number:salesNumber,status:'active'}
 const voice={id:app,application_name:'Anka Sales Voice',active:true,webhook_api_version:'2',webhook_event_url:url+'/functions/v1/sales-voice'}
 const writes=[]
 const opts={ready:true,app,url,from:salesNumber,api:async(path,p,method)=>{
  if(method==='PATCH'){writes.push([path,p]);Object.assign(n,p)}
  return path.startsWith('call_control')?voice:path.startsWith('phone_numbers?')?[n]:n
 }}
 await setup('inspect',opts)
 n.connection_id='555'
 await setup('activate',opts)
 n.connection_id=null;n.call_forwarding_enabled=true
 await setup('activate',opts)
 assert.equal(writes.length,0)
 n.call_forwarding_enabled=false
 assert((await setup('activate',opts)).ready)
 assert.deepEqual(writes,[['phone_numbers/123',{connection_id:app}]])
})

test('health reads only the matched device and never returns its identity',async()=>{
 const {deviceHealth,browserInvite}=await import('../../supabase/functions/sales-voice/inbound.js')
 const api=async(path,write)=>{
  assert.equal(write,undefined)
  if(path==='telephony_credentials/private')return {sip_username:'mine',resource_id:'connection:123'}
  assert.equal(path,'credential_connections/123')
  return {active:true,sip_uri_calling_preference:'internal'}
 }
 assert.deepEqual(await deviceHealth(api,{}),{device:'pending'})
 assert.deepEqual(await deviceHealth(api,{credential:'private',username:'wrong'}),{device:'invalid'})
 assert.deepEqual(await deviceHealth(api,{credential:'private',username:'mine'}),{device:'ready',sip:'internal'})
 assert.equal(atob(browserInvite(id+':agent',claim).client_state),id+':agent:'+claim)
})

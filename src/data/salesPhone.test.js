import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchesInvite,elapsed,micFailure,monitorAudio,registerPhone} from './salesPhone.js'
import {browserInvite} from '../../supabase/functions/sales-voice/inbound.js'

test('only an outstanding inbound invitation for the reserved device may be answered',()=>{
 const reservation={session:'known',leg:'leg',pair:'fresh'}
 const call={direction:'inbound',state:'ringing',telnyxIDs:{telnyxSessionId:'known'}}
 for(const args of [{direction:'outbound'},{state:'hangup'},{telnyxIDs:{}},{telnyxIDs:{telnyxSessionId:'other'}},
  {options:{customHeaders:[{name:'X-Anka-Pair',value:'old'}]}}])assert.equal(matchesInvite({...call,...args},reservation),false)
 assert.equal(matchesInvite(call,{}),false)
 assert.equal(matchesInvite(call,reservation),true)
 assert.equal(matchesInvite({...call,telnyxIDs:{telnyxLegId:'leg'}},reservation),true)
 for(const state of ['call:agent','pickup:id:claim']){
  const {custom_headers,client_state}=browserInvite(state,'fresh')
  for(const options of [{customHeaders:custom_headers},{clientState:client_state}]){
   assert.equal(matchesInvite({...call,options,telnyxIDs:{}},reservation),true)
   assert.equal(matchesInvite({...call,options},{...reservation,pair:'other'}),false)
  }
 }
})
test('time since provider answer and browser-specific microphone guidance',()=>{
 assert.equal(elapsed(2000,1000),'00:00')
 assert.equal(elapsed(0,63999),'01:03')
 assert.equal(elapsed(0,6000000),'100:00')
 assert.match(micFailure({name:'NotAllowedError'}),/blocked/)
 assert.match(micFailure({name:'NotFoundError'}),/No microphone/)
})
test('signaling alone never dials, media readiness starts once and cleanup ignores late events',()=>{
 const peer=new EventTarget(),events=[]
 const watch=()=>monitorAudio(peer,()=>events.push('dial'),()=>events.push('failed'))
 peer.connectionState='connecting'
 const detach=watch()
 const change=state=>{peer.connectionState=state;peer.dispatchEvent(new Event('connectionstatechange'))}
 change('connecting')
 assert.deepEqual(events,[])
 change('connected')
 change('connected')
 assert.deepEqual(events,['dial'])
 detach()
 change('failed')
 assert.deepEqual(events,['dial'])
 peer.connectionState=undefined
 peer.iceConnectionState='completed'
 const clean=watch()
 peer.iceConnectionState='failed'
 peer.dispatchEvent(new Event('iceconnectionstatechange'))
 clean()
 assert.deepEqual(events,['dial','dial','failed'])
})

test('ready is authoritative and a stalled secondary query cannot delay the call',async()=>{
 const calls=[]
 const client=fakeClient()
 client.getIsRegistered=()=>new Promise(()=>{})
 const close=registerPhone({open:async()=>client,ready:()=>calls.push('ready'),failed:()=>calls.push('failed')})
 await Promise.resolve()
 client.emit('ready')
 client.emit('ready')
 assert.deepEqual(calls,['ready'])
 close()
 assert.equal(client.closed,true)
})
function fakeClient(){
 const handlers={}
 return {
  on(event,handler){handlers[event]=handler},
  emit(event){handlers['telnyx.'+event]?.()},
  connect(){},disconnect(){this.closed=true}
 }
}
test('one fallback before reserve ignores old socket events, then fails closed after ready',async()=>{
 const clients=[fakeClient(),fakeClient()],routes=[],calls=[]
 const close=registerPhone({
  open:async alternate=>{routes.push(alternate);return clients[+alternate]},
  ready:()=>calls.push('ready'),failed:reason=>calls.push(reason)
 })
 await Promise.resolve()
 clients[0].emit('error')
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(clients[0].closed,true)
 clients[0].emit('ready')
 clients[0].emit('error')
 assert.deepEqual(calls,[])
 clients[1].emit('ready')
 clients[1].emit('error')
 assert.deepEqual(routes,[false,true])
 assert.deepEqual(calls,['ready','disconnected'])
 close()
})
test('hanging registration is bounded and cancel prevents delayed connection',async t=>{
 t.mock.timers.enable({apis:['setTimeout']})
 const calls=[]
 const close=registerPhone({open:async()=>fakeClient(),ready:()=>calls.push('ready'),failed:r=>calls.push(r),timeout:5})
 await Promise.resolve()
 t.mock.timers.tick(5)
 await Promise.resolve()
 t.mock.timers.tick(5)
 assert.deepEqual(calls,['network'])
 close()
 const late=fakeClient()
 const cancel=registerPhone({open:async()=>late,ready:()=>calls.push('ready'),failed:r=>calls.push(r)})
 cancel()
 await Promise.resolve()
 late.emit('ready')
 assert.deepEqual(calls,['network'])
 assert.equal(late.closed,true)
})

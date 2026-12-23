import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchesInvite,elapsed,micFailure,monitorAudio} from './salesPhone.js'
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

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {automaticReview} from '../../supabase/functions/sales-voice/transcription.js'
import {inbound,salesNumber} from '../../supabase/functions/sales-voice/inbound.js'

const id=crypto.randomUUID(),claim=crypto.randomUUID()
const outgoing={id,org:'org',agent:'rep',answered:'now',customer_leg:'customer/leg'}
const incoming={id,org:'org',picked:'manager',connected:'now',claim,control:'customer/leg'}
function fixture(){
 const calls=[],commands=[],confirmed=[],pending=[]
 const deps={
  claim:async ctx=>{
   calls.push(ctx)
   return calls.length===1?{control:'customer/leg',command:'one'}:{phase:'starting'}
  },
  api:async(path,body)=>commands.push({path,body}),
  transcript:async(op,ctx)=>confirmed.push({op,ctx}),
  defer:task=>pending.push(task)
 }
 return {calls,commands,confirmed,deps,drain:()=>Promise.all(pending)}
}
test('duplicate answer and status events only start one two-track command, without an agent assertion',async()=>{
 for(const [call,receiving] of [[outgoing,false],[incoming,true],[{...outgoing,quick_id:'quick'},false]]){
  const {calls,commands,confirmed,deps,drain}=fixture()
  await Promise.all([automaticReview(call,receiving,deps),automaticReview(call,receiving,deps)])
  await drain()
  assert.deepEqual(commands,[{path:'calls/customer%2Fleg/actions/transcription_start',
    body:{command_id:'one',transcription_engine:'Telnyx',transcription_tracks:'both'}}])
  assert.deepEqual(calls[0],{id,company:'org',incoming:receiving,...(receiving?{agent:'manager',claim}:{agent:'rep'})})
  assert.deepEqual(confirmed,[{op:'confirmed',ctx:{...calls[0],command:'one'}}])
 }
})
test('inbound answer on hold is ignored and both forms of bridge use the persisted caller',async()=>{
 const router=inbound({api:async()=>assert.fail(),app:'app',from:salesNumber,store:async op=>op==='connected'?incoming:null})
 const payload={call_control_id:'customer/leg',connection_id:'app'}
 assert.equal(await router.event('call.answered',payload),undefined)
 assert.equal(await router.event('call.bridged',payload),incoming)
 assert.equal(await router.event('call.answered',{...payload,call_control_id:'device',client_state:btoa('pickup:'+id+':'+claim)}),incoming)
})
test('no trigger before connection, on voicemail, recording, hangup, or an unclaimed inbound call',async()=>{
 const {calls,deps}=fixture()
 for(const change of [{answered:null},{stopped:'now'},{finished:'now'},{recording:true}])
  await automaticReview({...outgoing,...change},false,deps)
 for(const change of [{connected:null},{ended:'now'},{claim:null},{greeting:'now'},{recording:'now'}])
  await automaticReview({...incoming,...change},true,deps)
 assert.equal(calls.length,0)
})
test('disabled, already stopped and unavailable modes cannot send a command',async()=>{
 const {commands,deps}=fixture()
 for(const phase of ['manual','off','unavailable','on','uncertain']){
  deps.claim=async()=>({phase})
  assert.equal(await automaticReview(outgoing,false,deps),phase)
 }
 deps.claim=async()=>{throw Error()}
 assert.equal(await automaticReview(incoming,true,deps),'uncertain')
 assert.deepEqual(commands,[])
})
test('stop racing a late start or a provider timeout triggers an independent stop and never hangs up',async()=>{
 for(const timeout of [false,true]){
  const {commands,deps,drain}=fixture()
  deps.transcript=async()=>null
  if(timeout)deps.api=async(path,body)=>{commands.push({path,body});throw Error('timeout')}
  assert.equal(await automaticReview(outgoing,false,deps),'starting')
  await drain()
  assert.deepEqual(commands.map(c=>c.path.split('_').at(-1)),['start','stop'])
  assert.notEqual(commands[1].body.command_id,id)
 }
})
test('the connection webhook completes capture even without an open dialer or status poll',async()=>{
 const {commands,confirmed,deps}=fixture()
 delete deps.defer
 await automaticReview(incoming,true,deps)
 assert.equal(commands.length,1)
 assert.equal(confirmed[0].op,'confirmed')
})

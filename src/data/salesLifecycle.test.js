import test from 'node:test'
import assert from 'node:assert/strict'
import {lifecycle,prospectStage,reminder} from './salesLifecycle.js'

const now=Date.parse('2026-12-31T14:00Z')
const r={id:'r',name:'Practice',tasks:[],meetings:[],owner_id:'a'}
const m={id:'m',state:'pending',starts:'2026-12-31T15:00Z',ends:'2026-12-31T15:30Z',hold_until:'2026-12-31T13:00Z'}
test('a note is not contact, research and outcomes move without writing deals',()=>{
 assert.equal(prospectStage({...r,last_touch:now}),'New')
 assert.equal(prospectStage({...r,intel:{state:'ready'}}),'Research ready')
 assert.equal(prospectStage({...r,last_contact:now}),'Contacted')
 assert.equal(prospectStage({...r,latest_outcome:'Interested'}),'Interested')
 assert.equal(prospectStage({...r,latest_outcome:'Interested',declined:true}),'Restricted')
})
test('hold release keeps a visible request and a declined guest needs recovery',()=>{
 const check=meeting=>lifecycle([{...r,meetings:[meeting]}],[],now)[0]
 assert.equal(check(m).stage,'Requested')
 assert.equal(check(m).reason,'Hold released · Recheck time')
 assert.equal(check({...m,state:'accepted',calendar_state:'declined'}).stage,'Follow-up')
 assert.equal(check({...m,state:'accepted',calendar_state:'accepted'}).stage,'Confirmed')
 assert.equal(check({...m,state:'held'}).stage,'Discovery')
 assert.equal(check({...m,state:'missed'}).stage,'Follow-up')
})
test('newer activity suppresses escalation and promises sort ahead of ordinary tasks',()=>{
 const task={category:'promise',promised_at:'2026-12-29',due_at:'2026-12-30'}
 assert.equal(reminder({...r,tasks:[task],last_contact:'2026-12-31'},now).rank,1)
 assert.equal(reminder({...r,tasks:[task]},now).rank,0)
})
test('one deal linked twice counts once, won handoff tracks approval, return and kickoff',()=>{
 const rows=[{...r,meetings:[{...m,state:'held',deal:'d'},{...m,id:'m2',state:'held',deal:'d'}]},{...r,id:'i',inactive:true}]
 function visible(d){
  const result=lifecycle(rows,[{id:'d',...d}],now)
  assert.equal(result.length,1)
  return result[0].stage
 }
 assert.equal(visible({state:'open',milestone:'proposal'}),'Proposal')
 assert.equal(visible({state:'open',milestone:'negotiation'}),'Negotiation')
 assert.equal(visible({state:'won'}),'Won')
 assert.equal(visible({state:'won',review_requested:true}),'Owner approval')
 assert.equal(visible({state:'won',handed:true}),'Onboarding')
 assert.equal(visible({state:'won',handed:true,returned:true}),'Returned')
 assert.equal(visible({state:'won',accepted:true}),'Kickoff')
 assert.equal(visible({state:'lost'}),'Lost')
})

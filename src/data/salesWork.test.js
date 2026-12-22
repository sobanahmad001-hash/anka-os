import test from 'node:test'
import assert from 'node:assert/strict'
import {meetingLabel,nextContact,queueItems,matches,callMetrics,receiptKey} from './salesWork.js'
const empty={owner_id:'rep',name:'Alex',details:{company_name:'Hill',phone:'+1 (202) 555-0199'},tasks:[]}
const retry={...empty,tasks:[{title:'Callback',category:'retry',due_at:'2026-12-15T09:00Z'}]}
const promise={...empty,tasks:[{title:'Changed',category:'promise',due_at:'2026-12-15T09:59Z'}]}
test('same-day promise one minute late outranks retry and first touch',()=>{
 const q=queueItems([empty,retry,promise,{...promise,blocker:'Declined'}],Date.parse('2026-12-15T10:00Z'))
 assert.deepEqual(q.map(r=>r.priority),[0,2,3,6])
})
test('search formatted phone and company',()=>{assert.ok(matches(empty,'202555'));assert.ok(matches(empty,'hill'))})
test('incoming missed and plain notes never earn outbound or meeting credit',()=>{
 assert.deepEqual(callMetrics({kind:'Call',details:{direction:'incoming',outcome:'missed'}}),[0,0,0])
 assert.deepEqual(callMetrics({kind:'Note',summary:'Appointment booked'}),[0,0,0])
 assert.deepEqual(callMetrics({kind:'Call',details:{source:'Telnyx',direction:'outgoing',outcome:'completed',duration_seconds:13}}),[1,1,0])
 assert.deepEqual(callMetrics({kind:'Meeting',details:{event:'accept',meeting:'id'}}),[0,0,1])
})
test('request signature binds actor, contact and payload',()=>{assert.notEqual(receiptKey('a','b',{}),receiptKey('c','b',{}))})

test('waiting work cannot be closed by rep or selected by Save & Next',()=>{
 const held={...promise,id:'held',tasks:[{...promise.tasks[0],assignee:'closer'}]}
 const first={...empty,id:'free'}
 const now=Date.parse('2026-12-15T10:00Z')
 const [mine,theirs]=queueItems([held,first],now,'rep',false)
 assert.equal(mine.id,'free')
 assert.equal(theirs.tasks.length,0)
 assert.equal(theirs.waiting.length,1)
 assert.equal(nextContact([held,first],'free',now,'rep',false),undefined)
 assert.equal(nextContact([held,first],'held',now,'rep',false).id,'free')
 assert.equal(nextContact([{...first,meetings:[{state:'accepted'}]}],'held',now,'rep',false),undefined)
 assert.equal(nextContact([{...first,blocker:'Declined'}],'held',now,'rep',false),undefined)
})
test('prospect confirmation needs external evidence',()=>{
 const m={state:'accepted',invite:'confirmed'}
 assert.match(meetingLabel(m),/awaiting confirmation/)
 assert.equal(meetingLabel({...m,link:'https://example.invalid'}),'Prospect confirmed')
})

test('manual call outcomes and unknown directions never imply a verified connection',()=>{
 for(const details of [{direction:'outgoing',duration_seconds:25,outcome:'completed'},{source:'Telnyx',outcome:'completed',duration_seconds:2},{source:'Telnyx',direction:'out',outcome:'completed',duration_seconds:0}])
  assert.equal(callMetrics({kind:'Call',details})[1],0)
})

test('a failed or queued calendar change never counts an old confirmation',()=>{
 for(const calendar_state of ['queued','sending','error','failed','unknown','cancelled']){
  const label=meetingLabel({calendar_state,state:'accepted',invite:'confirmed',link:'https://example.test',zone:'Asia/Karachi'})
  assert.doesNotMatch(label,/Prospect confirmed/)
 }
})

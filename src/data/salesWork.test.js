import test from 'node:test'
import assert from 'node:assert/strict'
import {queueItems,matches,callMetrics,receiptKey} from './salesWork.js'
const empty={owner_id:'rep',name:'Alex',details:{company_name:'Hill',phone:'+1 (202) 555-0199'},tasks:[]}
const retry={...empty,tasks:[{title:'Callback',category:'retry',due_at:'2026-12-15T09:00Z'}]}
const promise={...empty,tasks:[{title:'Changed',category:'promise',due_at:'2026-12-15T09:59Z'}]}
test('same-day promise one minute late outranks retry and first touch',()=>{
 const q=queueItems([empty,retry,promise,{...promise,blocker:'Declined'}],Date.parse('2026-12-15T10:00Z'))
 assert.deepEqual(q.map(r=>r.priority),[1,2,3,6])
})
test('search formatted phone and company',()=>{assert.ok(matches(empty,'202555'));assert.ok(matches(empty,'hill'))})
test('incoming missed and plain notes never earn outbound or meeting credit',()=>{
 assert.deepEqual(callMetrics({kind:'Call',details:{direction:'incoming',outcome:'missed'}}),[0,0,0])
 assert.deepEqual(callMetrics({kind:'Note',summary:'Appointment booked'}),[0,0,0])
 assert.deepEqual(callMetrics({kind:'Call',details:{direction:'outgoing',outcome:'completed',duration_seconds:13}}),[1,1,0])
 assert.deepEqual(callMetrics({kind:'Meeting',details:{event:'accept',meeting:'id'}}),[0,0,1])
})
test('request signature binds actor, contact and payload',()=>{assert.notEqual(receiptKey('a','b',{}),receiptKey('c','b',{}))})

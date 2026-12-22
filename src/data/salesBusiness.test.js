import test from 'node:test'
import assert from 'node:assert/strict'
import {setStep,meetingAccess} from './salesBusiness.js'

test('booking only, independent proposal and closing grants, and dependent revocation',()=>{
 const close=setStep([],'close',true)
 assert.deepEqual(close,['discovery','pricing','close'])
 const rights=setStep(setStep(close,'proposal',true),'handoff',true)
 assert.deepEqual(setStep(rights,'close',false),['discovery','pricing','proposal'])
 assert.deepEqual(setStep(rights,'discovery',false),[])
})
test('same person, different business, exact owner and closer required',()=>{
 const board={businesses:[{id:'A',rights:['discovery','pricing','close','handoff']},{id:'B',rights:[]}],
  my_deals:[{id:'deal',owner:'rep',state:'open'}]}
 const m={business_pipeline:'A',closer:'rep',deal:'deal'}
 const access=()=>meetingAccess(board,m,'rep',false)
 assert.ok(access().close&&access().decision)
 assert.equal(access().proposal,false)
 assert.equal(access().negotiation,false)
 assert.equal(meetingAccess(board,{...m,business_pipeline:'B'},'rep',false).discovery,false)
 assert.equal(meetingAccess(board,m,'other',false).decision,false)
 assert.equal(meetingAccess({},m,'rep',false).discovery,false)
 board.my_deals[0].state='won'
 assert.ok(access().handoff)
 m.handoff_requested_at='saved'
 assert.equal(access().handoff,false)
 board.businesses[0].rights=[]
 assert.equal(access().close,false)
})
test('manager retains manual discovery on legacy bookings without a scope',()=>{
 assert.equal(meetingAccess({},{closer:'mgr'},'mgr',true).discovery,true)
 assert.equal(meetingAccess({},{closer:'mgr'},'mgr',false).discovery,false)
})

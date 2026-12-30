import test from 'node:test'
import assert from 'node:assert/strict'
import {repeatPlan,nextMeeting,alertText,pktDate} from './salesTeamMeetings.js'
test('weekday and custom recurrence stay in Pakistan time through weekends and year boundaries',()=>{
 assert.equal(pktDate(Date.parse('2027-01-01T20:00:00Z')),'2027-01-02')
 assert.equal(repeatPlan('2027-01-01','Weekdays',[],2).last,'2027-01-04')
 assert.equal(repeatPlan('2027-01-01','Daily',[],2).last,'2027-01-02')
 assert.equal(repeatPlan('2027-01-01','Weekly',[],2).last,'2027-01-08')
 assert.equal(repeatPlan('2027-01-01','Custom',[3,5],2).last,'2027-01-06')
 assert.equal(repeatPlan('2027-01-02','Weekdays',[],2),null)
 assert.equal(repeatPlan('2027-01-02','Once',[],8).count,1)
 assert.equal(repeatPlan('2027-01-02','Daily',[],61),null)
})
test('My Day ignores drafts, cancelled and ended meetings and raises two reminder levels',()=>{
 const at='2027-01-01T00:00Z',t=Date.parse(at)
 const meetings=['draft','cancelled','active'].map(state=>({state,starts:[at],minutes:10}))
 assert.equal(nextMeeting(meetings,t).state,'active')
 assert.equal(nextMeeting(meetings,t+600000),undefined)
 assert.deepEqual([16,15,5,0].map(m=>alertText(at,t-m*60000)),['Up next','Starting within 15 min','Starting within 5 min','In progress'])
})

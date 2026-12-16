import test from 'node:test'
import assert from 'node:assert/strict'
import {link,callBrief,prospectClock} from './salesCallBrief.js'
import {nextContact} from './salesWork.js'

const now=Date.parse('2026-12-16T16:00:00Z')
const row={id:'A',name:'Pat',owner_id:'agent',tasks:[],details:{company_name:'Example Heating',company_website:'example.com',industry:'HVAC',phone:'+1 512 555 0100'}}
const audit={firm:'Example Heating',industry:'HVAC',site:'https://www.example.com/contact',hypothesis:'Check routing',question:'Who answers?',evidence:[{url:'https://example.com',text:'Emergency service'}]}
test('saved zone wins, estimated phone region is explicit and unsupported locations stay unknown',()=>{
 const est=prospectClock(row.details,now)
 assert.equal(est.estimate,true)
 assert.match(est.time,/10:00/)
 assert.equal(prospectClock({...row.details,prospect_zone:'America/New_York'},now).estimate,false)
 assert.equal(prospectClock({phone:'+18005550100',timezone:'invalid'},now).time,'')
 assert.equal(prospectClock({...row.details,city:'London'},now).time,'')
})
test('company, contact, decision maker and research are independent',()=>{
 const b=callBrief(row,audit)
 assert.equal(b.firm,'Example Heating')
 assert.equal(b.contact,'Pat')
 assert.equal(b.decision,'')
 assert.equal(b.angle,'Check routing')
 assert.equal(b.label,'AI audit')
 assert.equal(b.opener,'Who answers?')
 assert.match(b.service,/After-hours/)
 assert.equal(callBrief({...row,task:{category:'promise'}},audit).follow,b.opener)
 assert.equal(callBrief({...row,task:{category:'promise'}},audit).opener.includes('calling back'),true)
})
test('ignore unsupported findings, stale company matches and unsafe URLs',()=>{
 for(const patch of [{firm:'Other'},{industry:'Real estate'},{site:'another.example'},{evidence:[]},{site:'javascript:alert(1)'}]){
  assert.equal(callBrief(row,{...audit,...patch}).label,'Discovery prompt')
 }
 for(const s of ['javascript:alert(1)','https://a:b@example.com','data:text/html,hi','ftp://example.com'])assert.equal(link(s),'')
 assert.equal(link('example.com'),'https://example.com/')
 const conflicting={...row,details:{...row.details,owner:'Sam'}}
 assert.equal(callBrief(conflicting,{...audit,identities:[{kind:'owner',value:'Tom',url:'example.com'}]}).decision,'')
})
test('website preparation has separate attribution, never reuse a previous domain',()=>{
 const pitch={url:'example.com',quote:'Emergency service',opener:'How can we help?'}
 const prepared={...row,preparation:{state:'ready',pitch}}
 assert.equal(callBrief(prepared).label,'Website research')
 pitch.ai={opportunity:'Review call routing',service:'Dispatch',opener:'Who is on call?'}
 assert.equal(callBrief(prepared).label,'AI opportunity')
 assert.equal(callBrief(prepared).service,'Dispatch')
 pitch.url='other.example'
 assert.equal(callBrief(prepared).label,'Discovery prompt')
})
test('one queue for initial selection and advancement skips missing phones and blocked contacts',()=>{
 const rows=[{...row,id:'B',details:{}},{...row,id:'C',blocker:'Stop'},row]
 assert.equal(nextContact(rows,null,now,'agent',false).id,'A')
 assert.equal(nextContact(rows,'A',now,'agent',false),undefined)
})


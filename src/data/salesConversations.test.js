import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recap, nextPromise, visibleEvents, canWrite, pickContacts, appendOnce, replySubject} from './salesConversations.js'

const touch={id:1,kind:'Call',at:100,notes:'Requested a site review.',outcome:'Interested'}
const email={id:2,kind:'Email',at:200,direction:'in',actor:'rep',subject:'Budget',body:'Private'}
const card={id:'a',name:'Example',owner:'rep',email:'customer@example.test',events:[email,touch]}

test('a newer email or note does not hide the last call',()=>{
 assert.equal(recap([email,{kind:'Note',at:201},touch]).id,1)
 assert.equal(recap([email]),null)
})
test('no invented call recap or transcript fallback',()=>{
 const noNotes={...touch,notes:'',transcript:'sensitive',summary:'Telnyx · completed'}
 assert.equal(recap([noNotes]).text,'No recap saved.')
 assert.equal(recap([{...noNotes,recap:{statements:[{summary:'Requested an audit.',quote:'Do not display'}]}}]).text,'Requested an audit.')
 assert.equal(recap([{...noNotes,outcome:'No answer'}]).text,'No answer')
})
test('latest unsuccessful attempt stays distinct from the previous conversation',()=>{
 const missed={id:3,at:300,kind:'Call',outcome:'No answer'}
 const last=recap([touch,missed])
 assert.equal(last.id,3)
 assert.equal(last.previous.text,touch.notes)
})
test('never show another mailbox body, subject, metadata or draft in private folders',()=>{
 const team=visibleEvents(card,'manager',true)
 assert.equal(team[0].kind,'Email')
 assert.equal(team[0].private,true)
 assert.ok(!JSON.stringify(team).includes('Private'))
 assert.equal(team[0].subject,undefined)
 assert.equal(pickContacts([card],'manager',true,'Inbox','',{}).length,0)
 assert.equal(pickContacts([card],'manager',true,'All','Budget',{}).length,0)
 assert.equal(visibleEvents(card,'different',false).length,0)
 assert.equal(visibleEvents(card,'rep',false)[0].body,'Private')
})
test('draft view scoped to actor and current contact, sent excludes pending and rejected',()=>{
 const c={...card,events:[{...email,direction:'out',state:'pending'}]}
 assert.equal(pickContacts([c],'rep',false,'Sent','',{}).length,0)
 assert.equal(pickContacts([c],'rep',false,'Drafts','',{rep:{a:{body:'hi'}}}).length,1)
 assert.equal(pickContacts([c],'manager',true,'Drafts','',{rep:{a:{body:'hi'}}}).length,0)
})
test('promises come before ordinary work and closed promises stay closed',()=>{
 const tasks=[{title:'A',due:7,category:'promise',completed:true},{title:'B',due:9,category:'promise'},{title:'C',due:1}]
 assert.equal(nextPromise(tasks).title,'B')
 assert.equal(nextPromise([{...tasks[1],completed_at:10}]),null)
})
test('email restrictions, wrong owners, missing addresses and disconnected senders cannot send',()=>{
 assert.ok(canWrite(card,'rep',false,true))
 assert.ok(canWrite(card,'manager',true,true))
 for(const change of [{email:''},{email_stop:true},{declined:true},{archived:true},{email:'bad'}])assert.ok(!canWrite({...card,...change},'rep',false,true))
 assert.ok(!canWrite(card,'other',false,true))
 assert.ok(!canWrite(card,'rep',false,false))
})
test('repeated inbound sync is idempotent and replies have one prefix',()=>{
 assert.equal(appendOnce(card.events,email).length,2)
 assert.equal(replySubject('Re: Budget'),'Re: Budget')
 assert.equal(replySubject('Budget'),'Re: Budget')
})
test('conversations with newer inbound mail surface first while call ordering stays independent',()=>{
 const other={...card,id:'b',events:[{...touch,at:300},{...email,at:150}]}
 assert.deepEqual(pickContacts([other,card],'rep',false,'Inbox','',{}).map(c=>c.id),['a','b'])
 assert.deepEqual(pickContacts([other,card],'rep',false,'Calls','',{}).map(c=>c.id),['b','a'])
})
test('compact call recap is bounded and can come from the CRM context shape',()=>{
 const previous={kind:'Call',occurred_at:'2026-12-01T10:00:00Z',notes:'long note '.repeat(80)}
 const r=recap([previous])
 assert.ok(r.text.length<=230)
 assert.equal(r.at,previous.occurred_at)
 assert.equal(r.source,'Agent notes')
})
test('live model recognizes agent notes without presenting provider labels as discussion',()=>{
 const event={kind:'Call',at:20,outcome:'Interested',summary:'Interested · Send a quote tomorrow'}
 assert.equal(recap([event]).text,'Send a quote tomorrow')
 assert.equal(recap([{...event,summary:'Telnyx · completed'}]).text,'No recap saved.')
 assert.equal(recap([{...event,summary:'Interested'}]).text,'No recap saved.')
})
test('mail eligibility requires the original address and the correct owner',()=>{
 const data=[{...card,id:'b',events:[{...email,actor:'different',direction:'out'}]}]
 assert.equal(pickContacts(data,'rep',false,'Sent','',{}).length,0)
 assert.equal(pickContacts([card],'rep',false,'Inbox','',{}).length,1)
 assert.equal(canWrite({...card,email:'broken email@example.test'},'rep',false,true),false)
})

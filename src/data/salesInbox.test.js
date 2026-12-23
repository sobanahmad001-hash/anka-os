import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inboxRows,filterInbox,threadEvents} from './salesInbox.js'

const card={id:'c',name:'River',company:'River Air',owner:'rep',events:[
 {kind:'Call',id:'v',direction:'incoming',at:20,outcome:'Missed call'},
 {kind:'Email',id:'e',actor:'rep',subject:'Price',body:'confidential',at:10,direction:'in'}]}
const q={request:'i',agent:'rep',source:'Website',stage:'Assigned',contact:'c',payload:{name:'River',notes:'Site redesign'},created_at:30}
const call={id:'v',contact:'c',at:20,voicemail:true,review:true}
const reply={contact:'c',id:'r',received_at:40,subject:'Campaign question'}
const state={actor:'rep',cards:[card],calls:[call],inquiries:[q],replies:[reply]}
test('one thread per linked contact, independent channel matches and no duplicate voice events',()=>{
 const rows=inboxRows(state)
 assert.equal(rows.length,1)
 assert.deepEqual(rows[0].events.map(e=>e.id),['r','i','v','e'])
 assert.equal(rows[0].events[2].voice.voicemail,true)
 for(const folder of ['All conversations','Website inquiries','Emails','Calls & voicemail','Campaign replies','Unread'])
  assert.equal(filterInbox(rows,{folder}).length,1,folder)
 assert.equal(filterInbox(rows,{query:'redesign'}).length,1)
 assert.equal(filterInbox(rows,{owner:'other'}).length,0)
})
test('unlinked records stay separate and only managers can see them',()=>{
 const data={...state,actor:'mgr',inquiries:[{...q,contact:null,agent:null}],calls:[{...call,contact:null}],replies:[{...reply,contact:null}]}
 assert.equal(inboxRows(data).length,0)
 const rows=inboxRows({...data,manager:true})
 assert.equal(filterInbox(rows,{owner:'unassigned'}).length,3)
 assert.equal(filterInbox(rows,{owner:'rep'}).length,1)
 assert.equal(JSON.stringify(rows).includes('confidential'),false)
 assert.equal(filterInbox(rows,{query:'Price'}).length,0)
})
test('read state is independent of handling, a new message restores unread',()=>{
 const read=new Set(['v','i','r','e'])
 assert.equal(filterInbox(inboxRows({...state,read}),{folder:'Unread'}).length,0)
 assert.equal(filterInbox(inboxRows({...state,read}),{folder:'Campaign replies'}).length,1)
 const rows=inboxRows({...state,read,replies:[{...reply,id:'r2'}]})
 assert.equal(filterInbox(rows,{folder:'Unread'}).length,1)
 assert.equal(filterInbox(rows,{folder:'Handled'}).length,0)
})
test('archive enriches call and social activity without restoring a private email',()=>{
 const events=threadEvents({...card,events:[...card.events,{kind:'Note',at:80,id:'s',notes:'Log'}]},'mgr',true,
 [{...card.events[1],body:'leak'},{kind:'Call',id:'v',transcript:true},{kind:'LinkedIn',id:'s',at:80,summary:'Received'}])
 assert.equal(events.length,3)
 assert.equal(events[0].kind,'LinkedIn')
 assert.equal(events[1].transcript,true)
 assert.equal(events[2].body,undefined)
})
test('closed cases and resolved replies remain searchable without generating unread badges',()=>{
 const rows=inboxRows({...state,cards:[{...card,events:[]}],calls:[],inquiries:[{...q,stage:'Won'}],replies:[{...reply,resolved_at:55}]})
 assert.equal(filterInbox(rows,{folder:'Handled'}).length,1)
 assert.equal(filterInbox(rows,{folder:'Unread'}).length,0)
 assert.equal(filterInbox(rows,{folder:'Inquiries',stage:'Won'}).length,1)
})

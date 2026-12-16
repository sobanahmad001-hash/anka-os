import {researchIntent} from './salesSearchIntent.js'
import {identifySite,candidatesFor} from '../../supabase/functions/sales-web-audit/discovery.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {observe,findings,citedAnswer} from '../../supabase/functions/sales-web-audit/observations.js'
import {prepareBrief,queuePlan,replyFor} from './salesPrecall.js'
import {queueItems,eligibleCalls} from './salesWork.js'
const url='https://example.org/',source={url,date:'2026-12-16',basis:'Main phone'}
const html='<a href="tel:512555010"><span>512-555-01</span>90</a><a href="/contact"><span>Schedule Now</span></a><h2>Customer reviews</h2>Service areas'
const page={...source,...observe(html,url)}
const checks=findings([page],[source])
const scan={report:{checks,pages:[source]}}
const row={id:'a',name:'Synthetic',details:{website:url,phone:'5125550190'},tasks:[],owner_id:'rep',meetings:[]}

test('checks anchor targets on matched pages and ranks proof above discovery',()=>{
 assert.deepEqual(checks.map(x=>x.kind),['digit','booking','reviews','local'])
 assert.deepEqual(findings([page],[]),[])
 assert.deepEqual(findings([page],[{url,basis:'Provided website'}]),[])
 const b=prepareBrief(row,null,scan)
 assert.match(b.quote,/512-555-0190 → tel:512555010/)
 assert.match(b.opener,/one more digit/)
 assert.match(replyFor('Show proof',b,row).answer,/Schedule Now/)
 assert.equal(replyFor('Show proof',b,row).search,false)
 assert.equal(replyFor('Check Google reviews',b,row).search,true)
 assert.match(replyFor('What if busy?',b,row).answer,/email/)
 assert.match(prepareBrief({...row,task:{category:'promise'}},null,scan).opener,/calling back/)
})
test('no manufactured fault from formatting, injected markup or absent evidence',()=>{
 assert.deepEqual(observe('<script>'+html+'</script><!--'+html+'--><a href="tel:+15125550190">512-555-0190</a>',url).found,[])
 assert.equal(observe('<a href="tel:8005550101">512-555-0190</a>',url).found[0].kind,'different')
 assert.equal(prepareBrief(row).label,'Discovery prompt')
 assert.equal(replyFor('Show proof',prepareBrief(row),row).search,false)
})
test('first 12 eligible websites preserve callback priority and skip other reps and restrictions',()=>{
 const rows=Array.from({length:20},(_,i)=>({...row,id:String(i)}))
 rows[1].owner_id='other';rows[2].blocker='Restricted';rows[3].details={phone:'1'}
 rows[18].tasks=[{category:'promise',assignee:'rep',due_at:'2020-01-01'}]
 const now=Date.now(),ready=eligibleCalls(queueItems(rows,now,'rep',false),now,'rep')
 const list=queuePlan(ready,'0')
 assert.equal(list.length,12)
 assert.equal(list[0].id,'18')
 assert.ok(list.every(x=>!['0','1','2','3'].includes(x.id)))
})
test('reject model URLs outside the actual web tool result and unsupported answers',()=>{
 const response={output:[{type:'message',content:[{text:JSON.stringify({answer:'Check service areas.',sources:[url,'https://invented.invalid']})}]}]}
 assert.equal(citedAnswer(response,[]),null)
 assert.deepEqual(citedAnswer(response,[url]).sources,[url])
 assert.equal(citedAnswer({},[url]),null)
})

test('explicit website questions bypass the generic call-brief answer',()=>{
 for(const q of ['Find website','Can you check their website?','do they have a website','audit their site','search their website']){
  assert.equal(researchIntent(q,row).kind,'site')
  assert.equal(researchIntent(q,{details:{company_name:'Fixture'}}).kind,'find')
 }
 assert.equal(researchIntent('search the web for a pitch',row).kind,'web')
 assert.equal(researchIntent('what should I pitch',row,'web').kind,'web')
 assert.equal(researchIntent('Check https://air.example.org/about?foo=1 please',row).origin,'https://air.example.org/')
 assert.equal(researchIntent('Check my notes',row).kind,'local')
 assert.equal(researchIntent('Show proof',row).kind,'local')
})
test('only one corroborated business website can supply contact evidence',()=>{
 const business={company:'Fixture Air',phone:'5125550190'}
 const match={url,text:'Fixture Air · 512-555-0190'}
 assert.equal(identifySite(business,[match]),url)
 assert.equal(identifySite(business,[{url,text:'Fixture Air · 512-555-0181'}]),null)
 assert.equal(identifySite({company:'Fixture Air'},[match]),null)
 assert.equal(identifySite(business,[match,{...match,url:'https://second.example.org/'}]),null)
 assert.deepEqual(candidatesFor(['https://www.facebook.com/fixture','https://www.yelp.com/biz/test',url,url+'about']),[url])
})
test('HVAC coaching uses package services, preserves callbacks and distinguishes extras',()=>{
 const hvac={...row,details:{...row.details,industry:'HVAC'}}
 const b=prepareBrief(hvac,null,scan)
 assert.match(b.service,/Growth & Marketing.*Website/)
 assert.match(b.opener,/one more digit/)
 assert.equal(b.plan.length,5)
 const reply=replyFor('Our services',b,hvac)
 assert.equal(reply.search,false)
 assert.match(reply.answer,/Optional only.*Google Ads/)
 assert.match(reply.answer,/Never guarantee/)
 assert.doesNotMatch(prepareBrief(hvac).service,/dispatch|automation/i)
 assert.match(prepareBrief({...hvac,task:{category:'promise'}},null,scan).opener,/calling back/)
 assert.equal(prepareBrief({...row,details:{industry:'Real estate'}}).plan,undefined)
})
test('a profile link is only proof of a link, never a posting frequency or ranking',()=>{
 const found=observe('<a href="https://www.facebook.com/sample">Facebook</a><a href="https://www.google.com/maps/place/sample">Maps</a><form>Request service</form>',url).found
 assert.deepEqual(found.map(x=>x.kind).sort(),['form','maps','social'])
 assert.equal(observe('<a href="https://www.facebook.com/sharer/">Share</a>',url).found.length,0)
})

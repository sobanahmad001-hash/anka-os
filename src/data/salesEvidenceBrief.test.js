import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareBrief,meetingBrief,replyFor} from './salesPrecall.js'
import {researchIntent} from './salesSearchIntent.js'
import {observe,findings} from '../../supabase/functions/sales-web-audit/observations.js'
import {routineSearchCeiling,searchRoute} from '../../supabase/functions/sales-web-audit/search.js'
const url='https://example.org/'
const page={url,basis:'Main phone',date:'2026-12-17'}
const html='<a href="/heating">Heating</a><a href="/contact">Schedule Now</a> 4.8 from 173 reviews <a href="tel:214555018">214-555-0188</a>'
const checks=findings([{...page,...observe(html,url)}],[page])
const row={details:{company:'Fixture',industry:'HVAC'},intel:{report:{site:url,pages:[page],checks}},meetings:[{state:'accepted',problem:'Weekend coverage',answer:'Call back Monday',next_step:'Review intake'}]}
test('eight areas use matched evidence with one priority and two alternatives',()=>{
 const b=prepareBrief(row)
 assert.deepEqual(checks.map(c=>c.kind),['digit','booking','rating','service'])
 assert.equal(b.audit.areas.length,8)
 assert.equal(b.audit.backups.length,2)
 assert.equal(b.audit.areas.find(a=>a.name==='Google Business Profile').item,undefined)
 assert.match(b.opener,/one more digit/)
 assert.equal(researchIntent('check website',row).kind,'site')
 assert.match(prepareBrief({...row,task:{category:'promise'}}).opener,/calling back/)
})
test('no wrong domain, stale report or blocked claim',()=>{
 for(const r of [{...row,details:{website:'elsewhere.example'}},{...row,blocker:'Restricted'},{...row,intel:{report:{...row.intel.report,refresh_failed:true}}}]){
  assert.equal(prepareBrief(r).checks.length,0)
 }
})
test('handover and chat use the existing evidence and booking without dispatch',()=>{
 const b=prepareBrief(row)
 assert.match(meetingBrief(row,row.meetings[0],b).join(' '),/Weekend coverage.*Call back Monday.*Review intake/)
 const reply=replyFor('Meeting prep',b,row)
 assert.equal(reply.search,false)
 assert.match(reply.answer,/Review intake/)
 assert.equal(replyFor('Talking points',b,row).answer.split('\n').length,3)
})
test('standard search declines an over-budget or expired catalog',()=>{
 const rate={model_id:'gpt-6-luna',input_usd_per_million:1,cached_input_usd_per_million:0.1,output_usd_per_million:5}
 const now=Date.parse('2026-12-17')
 assert.ok(routineSearchCeiling(rate,now)>10000)
 assert.equal(searchRoute(()=>{throw Error('missing pricing')},'gpt-6.1-sol'),null)
 assert.equal(routineSearchCeiling({...rate,cache_write_usd_per_million:2},now),null)
 assert.equal(routineSearchCeiling(rate,Date.parse('2027-02-01')),null)
})

test('separate scheduling and contact routes do not imply a missing booking option',()=>{
 const markup='<a href="/contact-us/">Request Service</a><a href="https://book.housecallpro.com/book/fixture">Request service from Fixture</a>4.8 out of 5 &middot; 170+ Google Reviews'
 const checks=findings([{...page,...observe(markup,url)}],[page])
 assert.equal(checks.find(c=>c.kind==='rating').proof,'4.8 out of 5 · 170+ Google Reviews')
 assert.equal(observe('170+ Google Reviews',url).found.some(x=>x.kind==='rating'),false)
 const b=prepareBrief(row,null,{report:{pages:[page],checks}})
 assert.match(b.opener,/both a contact page and a scheduling link/)
 assert.match(b.quote,/Housecall Pro/)
 const frame=observe('<iframe src="https://book.housecallpro.com/lead-form/fixture"></iframe>',url)
 assert.equal(frame.found[0].proof,'Housecall Pro service request form')
})

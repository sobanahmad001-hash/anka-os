import test from 'node:test'
import assert from 'node:assert/strict'
import {parseSalesCsv} from './salesCsv.js'
import {contactPreview, runContactImport} from './salesContactImport.js'

test('company-only names, phone and decision maker preserve the sales sheet context',()=>{
 const result=contactPreview([['Date','Company','Owner / Decision-Maker','Phone','Status','Email','Why / Pitch Angle'],
 ['','Example Co','Example owner','202-555-0112','Call back','Not found','Site audit']], 'HVAC')
 assert.equal(result.error,'')
 const [{entry}]=result.items
 assert.equal(entry.name,'Example Co')
 assert.equal(entry.company,entry.name)
 assert.equal(entry.industry,'HVAC')
 assert.equal(entry.email,'')
 assert.match(entry.brief,/Call back/)
 assert.match(entry.brief,/Example owner/)
 assert.match(entry.brief,/Site audit/)
})
test('job exports need a genuine contact channel',()=>{
 const p=contactPreview([['Company or brand','Role','Posting URL'],['Example','Marketing','https://example.org']])
 assert.match(p.error,/Phone or Email/)
 assert.equal(p.items.length,0)
})
test('CSV, alternate headers, split names, nonempty data and default industry',()=>{
 const p=contactPreview(parseSalesCsv('\uFEFFFirst_Name,Last name,Business Name,E-mail Address,Mobile #,Industry\r\nPat,Sample,Org,pat@example.org,,Services\r\n,,Team,,2025550123,\r\n'), 'HVAC')
 assert.equal(p.items.length,2)
 assert.deepEqual(p.items.map(({entry:e})=>[e.name,e.phone,e.email,e.industry]),[['Pat Sample','','pat@example.org','Services'],['Team','2025550123','','HVAC']])
})
test('ambiguous choices require an explicit mapping and never silently overwrite',()=>{
 const rows=[['Name','Phone','Mobile'],['Test','2025550100','2025550101']]
 assert.match(contactPreview(rows).error,/Phone/)
 assert.equal(contactPreview(rows,'',{phone:2}).items[0].entry.phone,'2025550101')
 assert.match(contactPreview([['Name','Email'],['Test','test@example.org']],'',{phone:1}).error,/once/)
})
test('exclude unusable, suppressed and declined records before starting',()=>{
 const p=contactPreview([['Company','Phone','Status','Lead Rating'],['One','','',''],['Two','2025550101','Not intersted',''],['Three','2025550102','','Skip'],['Four','2025550103','DNC',''],['Five','2025550104','Voicemail',''],['Six','—','','']])
 assert.deepEqual(p.items.map(i=>i.row),[6])
 assert.deepEqual(p.held.map(i=>i.row),[2,3,4,5,7])
})
test('existing headers and notes still work, with no owner override',()=>{
 const p=contactPreview([['Name','Company','Email','Website','Source','Source_URL','Brief','owner_id'],['Example','Co','a@example.org','example.org','List','https://example.org','A note','other']])
 const e=p.items[0].entry
 assert.equal(e.source_url,'https://example.org')
 assert.equal(e.brief,'A note')
 assert.equal(e.owner_id,undefined)
})
test('reject oversized imports and identify empty files',()=>{
 assert.match(contactPreview([]).error,/empty/i)
 assert.match(contactPreview([['Name','Phone'],...Array(1001).fill(['A','2025550111'])]).error,/1,000/)
})
const contacts=Array.from({length:146},(_,n)=>({row:n+2,entry:{name:String(n)}}))
test('146 rows run serially, reducing only rolled-back batches and retaining row numbers',async()=>{
 const saved=[],sizes=[],progress=[]
 const done=await runContactImport(contacts,async entries=>{
  sizes.push(entries.length)
  if(entries.length>3)return {error:{code:'57014',message:'canceling statement due to statement timeout'}}
  saved.push(...entries)
  const j=entries.findIndex(e=>e.name==='93')
  return {data:j<0?{added:entries.length,skipped:0}:{added:entries.length-1,skipped:1,reasons:[{row:j+1,reason:'Duplicate'}]}}
 },p=>progress.push(p.next))
 assert.deepEqual(saved,contacts.map(c=>c.entry))
 assert.equal(done.added,145)
 assert.equal(done.skipped,1)
 assert.equal(done.reasons[0].row,95)
 assert.equal(progress.at(-1),146)
 assert.ok(Math.max(...sizes)<=10)
})
test('single-row timeout stops, resume keeps confirmed progress',async()=>{
 let calls=0
 const send=async entries=>{
  calls++
  return entries.some(e=>e.name==='12')?{error:{code:'57014',message:'statement timeout'}}:{data:{added:entries.length,skipped:0}}
 }
 const p=await runContactImport(contacts,send)
 assert.ok(calls<20)
 assert.equal(p.next,12)
 assert.match(p.error,/14/)
 const saved=[]
 const done=await runContactImport(contacts,async entries=>{saved.push(...entries);return {data:{added:entries.length,skipped:0}}},()=>{},p)
 assert.deepEqual(saved,contacts.slice(12).map(c=>c.entry))
 assert.equal(done.added,146)
})
test('no automatic retry of uncertain network, permission or malformed results',async()=>{
 for(const result of [{error:{message:'Forbidden'}},{data:null},{data:{added:1,skipped:0}},null]){
  let calls=0
  const out=await runContactImport(contacts,async()=>{calls++;if(!result)throw Error('Network');return result})
  assert.equal(calls,1)
  assert.equal(out.next,0)
  assert.ok(out.error)
 }
})
test('review exports cannot be reimported accidentally',()=>{
 const p=contactPreview([['Company','Phone','Reason held'],['Example','2025550123','Review']])
 assert.equal(p.items.length,0)
 assert.equal(p.held.length,1)
})
test('stop dispatching batches if user navigates away',async()=>{
 let live=true
 const result=await runContactImport(contacts,async entries=>{
  live=false
  return {data:{added:entries.length,skipped:0}}
 },()=>{},null,()=>live)
 assert.equal(result.next,8)
})

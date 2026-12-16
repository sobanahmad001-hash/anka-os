import test from 'node:test'
import assert from 'node:assert/strict'
import {widths,nextStep,summary,safePreview} from './draftReview.js'
import {layoutBatch,layoutCandidates,sitePreview} from './siteLibrary.js'

test('old publication never clears a hold, changed design or unsaved conversion',()=>{
 const page={release:{outcome:'succeeded'},delivery:{stage:'verified',build:'new',current:true}}
 assert.equal(nextStep(page,false),'Verified live')
 assert.match(nextStep(page,true),/changed Figma/)
 page.delivery.current=false
 assert.match(nextStep(page,false),/latest draft/)
 page.delivery.site={current:false}
 assert.match(nextStep(page,false),/shared layout/)
 page.delivery.hold=true
 assert.match(nextStep(page,false),/hold/)
 page.release.outcome='unresolved'
 assert.match(nextStep(page,false),/original publication/)
})
test('browser report contains counts only and cannot substitute for approval',()=>{
 const rows=widths.map(width=>({width,images:7,errors:[],warnings:['example']}))
 const delivery={approved:true,current:true,stage:'implementation'}
 assert.match(nextStep({delivery}),/Check saved/)
 delivery.check={widths:summary(rows)}
 assert.deepEqual(delivery.check.widths.map(r=>r.width),[1920,1440,1024,768,390,360])
 assert.doesNotMatch(JSON.stringify(delivery),/example/)
 assert.match(nextStep({delivery}),/Review current/)
 delivery.check.widths[2].issues=1
 assert.match(nextStep({delivery}),/Resolve draft/)
 assert.throws(()=>safePreview('<!doctype html>','https://example.org/path'),/origin/)
})
const theme={id:'theme',family:'theme',target:'one'}
const layout={id:'layout',family:'location',target:'one'}
const pages=Array.from({length:31},(_,i)=>({id:'p'+i,target:'one',approved:true,package:'pkg'+i,copy:'copy'+i,
 bound:{id:'old'+i,family:'location',original:'media'+i,target:'one',current:false}}))
test('30-page reuse keeps independent site versions, content and media',()=>{
 const ids=pages.map(p=>p.id)
 const result=layoutBatch(pages,ids.slice(0,30),theme,layout)
 assert.equal(result.length,30)
 result.forEach((r,i)=>assert.deepEqual(r,{page:'p'+i,previous:'old'+i,package:'pkg'+i,copy:'copy'+i,original:'media'+i,
  target:'one',layout:'layout',theme:'theme',family:'location',options:{}}))
 assert.throws(()=>layoutBatch(pages,ids,theme,layout))
 assert.throws(()=>layoutBatch(pages,['p1','p1'],theme,layout))
})
test('exclude protected, unchanged, different-family and wrong-site pages',()=>{
 for(const change of [{target:'two'},{approved:false},{blocked:true},{state:'verification'},{state:'reconcile'},
  {bound:{family:'article',target:'one'}},{bound:{...pages[0].bound,current:true,theme:'theme',layout:'layout',copy:'copy0'}}]){
  const data=[{...pages[0],...change}]
  assert.equal(layoutCandidates(data,theme,layout).length,0)
  assert.throws(()=>layoutBatch(data,['p0'],theme,layout))
 }
 assert.deepEqual(layoutCandidates(pages,theme,{...layout,target:'other'}),[])
})
test('section styles preserve approved text order and escape content',()=>{
 const result=sitePreview({theme:{accent:'#123456'},layout:{sections:'inset,accent'},body:'one\r\n\r\n<script>two</script>\n\nthree'})
 assert.match(result,/background-color:#f3f5f7.*one.*border-left:4px solid #123456.*&lt;script&gt;two.*three/)
 assert.doesNotMatch(result,/<script>/)
})

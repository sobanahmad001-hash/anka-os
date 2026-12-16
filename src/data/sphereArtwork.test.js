import test from 'node:test'
import assert from 'node:assert/strict'
import {fitText,approvedBox,checkTypeface} from './sphereArtwork.js'
import {buildQueue} from './teamQueue.js'

test('A missing brand font cannot silently fall back during export',async()=>{
 const fonts={load:async()=>[],check:()=>true,ready:Promise.resolve()}
 const ctx={measureText(){return {width:this.font.includes('"Installed"')?300:200}}}
 await assert.rejects(checkTypeface(ctx,'Absent','Headline',fonts),/Install or load/)
 await checkTypeface(ctx,'Installed','Headline',fonts)
 await checkTypeface(ctx,'Webfont','Headline',{...fonts,load:async()=>[{}]})
})

for(const kind of ['guideline_general','project_task','engagement_work_item','page']){
 test(kind+' routes from copy review to production and back for design review',()=>{
  const status=extra=>buildQueue([{project_id:'p',lanes:['manager','content','marketing'],designs:[],
    cards:[{id:'a',kind,title:'Brand',ready:true,needs_design:true,...extra}]}],'manager','reviewer','2026-12-16')[0].status
  assert.equal(status({}),'Review copy')
  assert.equal(status({copy_approved:true,designer:'d'}),'In design')
  assert.equal(status({copy_approved:true,designer:'d',matches_copy:true,design_status:'ready_for_internal_review'}),'Review design')
  assert.equal(status({needs_design:false}),'Review copy')
 })
}

test('Text fits in the approved area or is rejected',()=>{
 const measure=(s,px)=>s.length*px
 const box=approvedBox({x:5,y:10,width:50,height:30},1000,1000)
 assert.deepEqual(box,{x:50,y:100,width:500,height:300})
 const {lines,size}=fitText('A headline that wraps',box,measure)
 assert.ok(lines.length>1 && lines.length*size*1.18<=box.height && lines.every(s=>measure(s,size)<=box.width))
 assert.throws(()=>fitText('x'.repeat(100),box,measure))
 assert.throws(()=>fitText('',box,measure))
 assert.throws(()=>approvedBox({x:90,y:10,width:30,height:30},1000,1000))
})

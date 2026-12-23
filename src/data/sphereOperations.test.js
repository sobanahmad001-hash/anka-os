import test from 'node:test'
import assert from 'node:assert/strict'
import {buildQueue,workspaces,decisionGroups,firstWeek} from './teamQueue.js'

const p={project_id:'home',project_name:'HomeSentra',lanes:['manager','marketing','content'],content_view:true,pipeline:{next:'M3 · Check identity'},cards:[]}
test('Content defaults to personal work without losing manager access or claiming a colleague’s work',()=>{
 assert.deepEqual(workspaces([p],true),['studio','manager'])
 const card={kind:'page',id:'home',title:'Home',shared_manager:true,assignee:'another'}
 for(const mode of ['manager','studio'])assert.equal(buildQueue([{...p,cards:[card]}],mode,'me')[0].actionable,false)
 assert.equal(buildQueue([{...p,cards:[{...card,assignee:'me'}]}],'studio','me')[0].actionable,true)
})
test('One decision per project and milestone even with no assignments',()=>{
 const plan={...p,project_id:'a',pipeline:{next:'M1 · Review plan'},cards:Array.from({length:163},(_,id)=>({kind:'project_task',title:'Post',id,dependency:{title:'M1 · Approve plan'}}))}
 const projects=[plan,p,{...p,project_id:'r',intake:'discovery',pipeline:null}]
 assert.deepEqual(decisionGroups(projects,buildQueue(projects,'manager','me')).map(g=>[g.step,g.items.length]),[['1',163],['3',0],['0',0]])
})
test('First week skips old targets, respects Monday boundaries and keeps dates separate',()=>{
 const eligible=['2027-01-01','2027-01-04','2027-01-06','2027-01-11'].map((date,id)=>({id,date}))
 assert.deepEqual(firstWeek(eligible,'2027-01-04').map(x=>x.id),[1,2])
})

import {pageProgress,canBatch} from './sphereProduction.js'
import {calendarEvents} from './teamViews.js'
test('HomeSentra rehearsal preserves About Us and separates reference, draft, QA, release and verification',()=>{
 const about=Object.freeze({kind:'page',id:'about',stage:'verified',delivery:{build:true,current:true}})
 const card={kind:'page',id:'home',title:'Homepage',copy_number:5,design_number:2,needs_design:true,ready:true,copy_approved:true,designer:'designer',matches_copy:false}
 const queue=(patch={})=>buildQueue([{...p,cards:[{...card,...patch}]}],'manager','manager')[0]
 for(const step of ['0','1','2','3','4','5']){
   const row=queue({dependency:{title:'M'+step+' · Review'}})
   assert.equal(row.actionable,false)
   assert.equal(decisionGroups([], [row])[0].step,step)
 }
 assert.equal(queue().nextAction,'Waiting for Designer')
 assert.equal(queue({matches_copy:true,design_status:'ready_for_internal_review'}).review,true)
 const page={...card,version:'copy5',copy:true,approved:true,requiresDesign:true}
 assert.match(pageProgress(page),/WordPress draft/)
 page.delivery={stage:'qa',approved:true,package:'v5',source:'desktop-mobile',build:true,current:true,check:{widths:[360,390,768,1024,1280,1440].map(width=>({width,issues:0}))}}
 assert.equal(canBatch(page),false)
 Object.assign(page.delivery,{stage:'release',seoMatches:true,accepted:true,qa:true})
 assert.equal(canBatch(page),true)
 assert.match(pageProgress(page),/M6/)
 const decisions={6:{home:{package:'v5',source:'desktop-mobile'}}}
 assert.match(pageProgress(page,decisions),/M7/)
 page.delivery.source='different frames'
 assert.match(pageProgress(page,decisions),/M6/)
 page.delivery.check.widths[0].issues=1
 assert.equal(canBatch(page),false)
 assert.equal(queue({approved:true,execution_state:'release'}).done,undefined)
 assert.equal(queue({approved:true,execution_state:'verification'}).verification,true)
 assert.equal(queue({approved:true,execution_state:'verified'}).done,true)
 assert.match(pageProgress(about),/Verified/)
})
test('Email release time, calendar target and editorial deadline stay distinct',()=>{
 const events=calendarEvents([{key:'email',card:{calendar_date:'2027-01-06',deadline:'2027-01-04',email_release:{state:'scheduled',due:'2027-01-07T12:00:00Z'}}}])
 assert.deepEqual(events.map(e=>e.type),['Work due','Target date','Email · scheduled'])
})

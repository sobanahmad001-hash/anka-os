import test from 'node:test'
import assert from 'node:assert/strict'
import {designProject,designStatus,designIntent,designJourney} from './designerGuide.js'
import {buildQueue} from './teamQueue.js'

const task={kind:'project_task',id:'a',source_kind:'page',source_id:'web',title:'Design · Homepage',copy_number:5,design_number:2,assignee:'me',design_status:'ready_for_client_review',dependency:{title:'M4 · Review search intent and sitemap',owner:'Manager'}}
const other={kind:'project_task',id:'b',source_kind:'engagement_work_item',source_id:'social',title:'Social post',assignee:'me'}
const project={project_id:'p',lanes:['design'],intake:'active',design_progress:{website:true,approved:3,revision:8},designs:[task,other]}
const rows=buildQueue([project],'design','me')
const home=rows.find(x=>x.kind==='page'),post=rows.find(x=>x!==home)
test('project guide follows approvals and keeps the individual block ahead of earlier review evidence',()=>{
 const view=designStatus(project,rows,home)
 assert.match(view.next.label,/M4/)
 assert.equal(view.counts.ready,1)
 assert.equal(view.counts.waiting,1)
 assert.equal(view.context.area,'Brief')
 assert.match(view.context.reason,/M4/)
 assert.match(view.summary,/Manager/)
 assert.doesNotMatch(view.summary,/Social post/)
 assert.equal(designProject({...project,design_progress:{approved:2}}).find(x=>x.status==='Next').label,'M3 · Visual identity')
 assert.equal(designProject({...project,design_progress:{approved:3,website:false}}).length,4)
 assert.equal(designProject({...project,design_progress:null})[4].status,'Unconfirmed')
 assert.equal(designProject({...project,intake:'discovery',design_progress:{approved:0}})[0].status,'Next')
})
test('the designer moves between a brief, current copy, saving, feedback, submission and completion',()=>{
 const row={...home,dependency:null,card:{...task,dependency:null,design_status:'in_production'}}
 const evidence={project:'p',id:'a',kind:'project_task',copy:5,design:2,linked:true,canSubmit:true}
 assert.equal(designJourney(post).area,'Brief')
 assert.equal(designJourney(row,evidence).area,'Submit')
 assert.match(designJourney(row,{...evidence,dirty:true}).action,/Unsaved/)
 assert.match(designJourney(row,{...evidence,stale:true}).action,/Updated copy/)
 assert.match(designJourney(row,{...evidence,missingReviewer:true}).action,/Reviewer needed/)
 assert.notEqual(designJourney(row,{...evidence,project:'different',stale:true}).action,'Updated copy')
 assert.equal(designJourney({...home,dependency:null}).area,'Feedback')
 assert.match(designJourney({...row,changesDue:true}).action,/Changes requested/)
 assert.ok(designJourney({...row,done:true}).items.every(x=>x.status==='Complete'))
 assert.equal(designJourney({...row,done:true,card:{...task,status:'cancelled'}}).items[0].status,'Cancelled')
})
test('private design chat opens relevant work by design task key and never acts as manager',()=>{
 for(const q of ['What is my next step?', 'Why is the homepage blocked?', 'What can I work on?'])assert.equal(designIntent(q,rows,home).area,'Progress')
 assert.equal(designIntent('Show the homepage brief',rows,post).key,home.key)
 assert.equal(designIntent('Open media',rows,post).area,'Media')
 assert.equal(designIntent('Show feedback',rows,post).area,'Feedback')
 assert.equal(designIntent('Submit for review',rows,post).area,'Submit')
 for(const q of ['Approve M4','Reassign to me','Publish','Do not submit'])assert.equal(designIntent(q,rows,post),null)
})
test('only valid same-file Figma pairs are proposed on the active editable page',()=>{
 const row={...home,dependency:null}
 const desktop='https://www.figma.com/design/abc/site?node-id=1-2',mobile=desktop.replace('1-2','1-3')
 const q='Use desktop '+desktop+' mobile '+mobile
 assert.deepEqual(designIntent(q,[row],row).patch,{desktop,mobile})
 for(const bad of [q.replace(mobile,desktop),q.replace('abc','other'),q.replace('www.figma.com','untrusted.test')])assert.ok(!designIntent(bad,[row],row).patch)
 assert.ok(!designIntent(q,rows,home).patch)
 assert.ok(!designIntent(q,rows,null).patch)
 assert.deepEqual(designIntent('Link '+desktop,rows,post).patch,{figma:desktop})
})

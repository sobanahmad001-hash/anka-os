import {useExecutionNavigation} from '../config/executionNavigation.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {workspaces,projectsFor,buildQueue,visibleQueue} from './teamQueue.js'

const project={project_id:'p',project_name:'Home',lanes:['manager','content','marketing'],designs:[],cards:[]}
const page={kind:'page',id:'1',title:'Homepage',ready:true,needs_design:true}
const calendar={kind:'project_task',id:'2',title:'New post',approved:true}
const rows=(cards,mode='manager')=>buildQueue([{...project,cards}],mode,'me','2026-12-15')

test('fresh manager can create a first project and combined grants preserve project scope',()=>{
  assert.deepEqual(workspaces([],true),['manager'])
  const projects=[{...project,lanes:['design','content']},{...project,project_id:'q',lanes:['marketing']}]
  assert.deepEqual(workspaces(projects,false),['design','studio'])
  assert.equal(projectsFor(projects,'design').length,1)
  assert.equal(projectsFor(projects,'manager').length,0)
  assert.equal(projectsFor(projects,'studio').length,2)
})

test('review queue distinguishes copy, assignment, changes and design made from outdated text',()=>{
  assert.equal(rows([page])[0].status,'Review copy')
  const approved={...page,copy_approved:true}
  assert.equal(rows([approved])[0].blocked,true)
  const assigned={...approved,designer:'person',design_number:1,design_status:'ready_for_internal_review'}
  assert.equal(rows([assigned])[0].status,'Update for new copy')
  assert.equal(rows([{...assigned,change_target:'design',matches_copy:true}])[0].changesDue,true)
  assert.equal(rows([{...assigned,matches_copy:true}])[0].status,'Review design')
  assert.deepEqual(visibleQueue(rows([page,approved]),'Review','','').map(r=>r.status),['Review copy'])
})

test('My Day prioritizes returned work and distinguishes overdue work from publication date',()=>{
  const mine={...page,assignee:'me',ready:false,deadline:'2026-12-14'}
  const queue=rows([mine,{...mine,id:'3',assignee:'other'},calendar,
    {...mine,id:'4',deadline:'2026-12-18',change_target:'copy',change_assignee:'me'}],'studio')
  assert.deepEqual(visibleQueue(queue,'My Day','','').map(r=>r.card.id),['4','1','2'])
  assert.equal(queue[0].late,false)
  assert.equal(visibleQueue(queue,'Calendar','','').find(r=>r.card.id==='2').status,'Ready to deliver')
  assert.equal(visibleQueue(queue,'My Day','post','all').length,1)
})

test('designer notification maps to linked source and only assigned work is used in design mode',()=>{
  const [item]=buildQueue([{...project,lanes:['design'],cards:[calendar],unread:[{kind:'page',id:'1',task:'task',unread:2,mentions:1}],
    designs:[{kind:'project_task',id:'task',title:'Design',source_kind:'page',source_id:'1',changes:'Shorter headline'}]}],'design','me')
  assert.equal(item.kind,'page')
  assert.equal(item.sourceId,'1')
  assert.equal(item.mentions,1)
  assert.equal(item.changesDue,true)
  assert.equal(item.calendar,false)
})

test('delivery results reflect partial confirmation and uncertain delivery',()=>{
  const delivery=(...states)=>rows([{...calendar,deliveries:states.map(state=>({state}))}])[0]
  assert.equal(delivery('unknown').blocked,true)
  assert.equal(delivery('submitted','delivered').done,undefined)
  assert.equal(delivery('delivered').done,true)
})

test('my urgent draft stays ahead of a manager review and pending design assignment',()=>{
  const queue=rows([
    {...page,assignee:'me'},
    {...page,assignee:'me',id:'2',copy_approved:true},
    {...page,assignee:'me',id:'3',ready:false,priority:'urgent',deadline:'2026-12-15'}
  ],'studio')
  assert.deepEqual(visibleQueue(queue,'My Day').map(r=>[r.card.id,r.actionable,r.group]),
    [['3',true,'Due today'],['2',false,'Waiting'],['1',false,'Waiting']])
  assert.equal(queue[0].nextAction,'Draft copy')
  assert.equal(visibleQueue(queue,'My Day','waiting').length,2)
})

test('designer revision has its own owner and does not override an assigned writer',()=>{
  const revision={...page,assignee:'me',designer:'other',change_target:'design',change_assignee:'other',designer_name:'Designer'}
  const [writer]=rows([revision],'studio')
  assert.equal(writer.mine,true)
  assert.equal(writer.actionable,false)
  assert.equal(writer.nextAction,'Waiting for Designer')
  const [designer]=buildQueue([{...project,lanes:['design'],designs:[{...revision,changes:'Fix spacing'}]}],'design','other')
  assert.equal(designer.actionable,true)
  assert.equal(designer.nextAction,'Revise design')
  const [missing]=rows([{...revision,designer:null}])
  assert.equal(missing.nextAction,'Assign designer')
  assert.equal(missing.blocked,true)
  assert.equal(missing.review,undefined)
})

test('editorial deadlines stay separate from scheduled publication and calendar includes dated pages',()=>{
  const scheduled={...calendar,deadline:'2026-12-10',calendar_date:'2026-12-16',
    deliveries:[{state:'scheduled',due:'2026-12-16'}]}
  const queue=rows([{...page,deadline:'2026-12-09'},scheduled,{...calendar,id:'3',calendar_date:'2026-12-20'}],'studio')
  const [dated,scheduledRow,ready]=visibleQueue(queue,'Calendar')
  assert.equal(dated.card.id,'1')
  assert.equal(dated.late,true)
  assert.equal(scheduledRow.late,false)
  assert.equal(scheduledRow.actionable,false)
  assert.equal(scheduledRow.publication,'2026-12-16')
  assert.equal(ready.actionable,true)
  assert.equal(ready.due,undefined)
  const [overdue]=buildQueue([{...project,cards:[scheduled]}],'manager','actor','2026-12-17')
  assert.equal(overdue.late,true)
  assert.equal(overdue.nextAction,'Verify publication')
})

test('removed writer and incomplete grants route to people able to act',()=>{
  const missing={...page,ready:false,writer_removed:true}
  assert.equal(rows([missing])[0].nextAction,'Reassign writer')
  assert.equal(rows([missing],'studio')[0].actionable,false)
  const [marketing]=buildQueue([{...project,lanes:['marketing'],cards:[{...page,ready:false}]}],'studio','writer')
  assert.equal(marketing.actionable,false)
  const [content]=buildQueue([{...project,lanes:['content'],cards:[calendar]}],'studio','writer')
  assert.equal(content.actionable,false)
  assert.equal(rows([{...page,ready:false}])[0].nextAction,'Assign a writer')
})

test('direct assignments stay personal, scoped and separate from publishing and approval',()=>{
 const direct={kind:'project_task',id:'d',title:'Audit',lane:'marketing',assignee:'me',status:'ready',due:'2026-12-15'}
 const p={...project,lanes:['marketing'],direct:[direct,{...direct,id:'u',assignee:'other'},{...direct,id:'o',lane:'content'}]}
 const queue=buildQueue([p],'studio','me','2026-12-16')
 assert.equal(queue.length,1)
 assert.equal(visibleQueue(queue,'My Day')[0].direct,true)
 assert.equal(queue[0].late,true)
 assert.equal(visibleQueue(queue,'Review').length,0)
 assert.equal(visibleQueue(queue,'Calendar').length,1)
 assert.equal(buildQueue([{...p,cards:[{...calendar,id:'d'}]}],'studio','me').length,1)
 assert.equal(buildQueue([p],'design','me').length,0)
})

test('execution navigation uses active management access regardless of browser preferences',()=>{
 assert.equal(useExecutionNavigation('actor',{role:'system_owner',status:'active'})[0],true)
 assert.equal(useExecutionNavigation('actor',{role:'operations_admin',status:'revoked'})[0],false)
 assert.equal(useExecutionNavigation('actor',{role:'contributor',status:'active'})[0],false)
 assert.equal(useExecutionNavigation('actor',null)[0],false)
})

test('direct assignments wait for discovery and plan approval in My Work',()=>{
 const p={...project,lanes:['marketing'],direct:[{kind:'project_task',id:'direct',lane:'marketing',assignee:'me',status:'ready'}]}
 for(const intake of ['discovery','plan']){
  const [row]=buildQueue([{...p,intake}],'studio','me')
  assert.ok(row.direct&&row.blocked&&!row.actionable)
 }
 assert.equal(buildQueue([{...p,intake:'active'}],'studio','me')[0].blocked,false)
})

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
  assert.equal(visibleQueue(rows([page,approved]),'Review','','').length,2)
})

test('My Day prioritizes returned work and distinguishes overdue work from publication date',()=>{
  const mine={...page,assignee:'me',ready:false,deadline:'2026-12-14'}
  const queue=rows([mine,{...mine,id:'3',assignee:'other'},calendar,
    {...mine,id:'4',deadline:'2026-12-18',change_target:'copy',change_assignee:'me'}],'studio')
  assert.deepEqual(visibleQueue(queue,'My Day','','').map(r=>r.card.id),['4','1','2'])
  assert.equal(queue[0].late,false)
  assert.equal(visibleQueue(queue,'Calendar','','')[0].status,'Ready to deliver')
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

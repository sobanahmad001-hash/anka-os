import test from 'node:test'
import assert from 'node:assert/strict'
import {buildQueue,visibleQueue} from './teamQueue.js'

const rows=(cards,mode='manager',actor='manager')=>buildQueue([{
  project_id:'p',project_name:'Scope',lanes:mode==='manager'?['content','manager','marketing']:['content','marketing'],
  cards:cards.map((c,index)=>({kind:'page',title:'Work '+index,id:String(index),...c})),designs:[],
}],mode,actor,'2026-12-17')

test('writers cannot claim unassigned pages including abandoned drafts',()=>{
  for (const writer of ['former','writer']) {
    const queue=rows([{author:'former',copy_number:2,change_target:'copy',change_assignee:'former'}],'studio',writer)
    assert.equal(queue[0].actionable,false)
    assert.equal(visibleQueue(queue,'My Day').length,0)
  }
  const queue=rows([{writer_removed:true},{},{assignee:'writer'}])
  assert.deepEqual(visibleQueue(queue,'Overview','','assignment').map(r=>r.nextAction),['Reassign writer','Assign a writer'])
})

test('unmapped sources and website inventory stay outside active counts',()=>{
  const queue=rows([{kind:'project_task',item_type:'legacy'},{item_type:'inventory'},{item_type:'page'}])
  assert.equal(visibleQueue(queue,'Overview').length,1)
  assert.equal(visibleQueue(queue,'Reconcile')[0].legacy,true)
  assert.equal(visibleQueue(queue,'Inventory')[0].inventory,true)
  assert.equal(visibleQueue(queue,'Calendar').length,0)
})

test('approved pages remain visible through proof, ordinary tasks use artifact acceptance',()=>{
  const queue=rows(['implementation','client','qa','release','verification','hold','verified']
    .map(execution_state=>({approved:true,execution_state})).concat([{kind:'project_task',item_type:'task',approved:true,execution_state:'verified'}]))
  const active=visibleQueue(queue,'Overview')
  assert.equal(active.length,6)
  assert.equal(visibleQueue(queue,'Overview','','implementation').length,3)
  assert.equal(visibleQueue(queue,'Overview','','client').length,1)
  assert.equal(visibleQueue(queue,'Overview','','verification').length,1)
  assert.equal(queue.some(r=>r.calendar),false)
})

test('a missing independent reviewer or unfinished prerequisite prevents review',()=>{
  const queue=rows([{ready:true,next_owner:null},{ready:true,next_owner:'another'},
    {ready:true,dependency:{title:'Source page',owner:'Content specialist'}}])
  assert.equal(queue.some(r=>r.actionable),false)
  assert.equal(queue.find(r=>r.card.id==='0').status,'Independent reviewer needed')
  assert.equal(queue.find(r=>r.dependency).owner,'Content specialist')
  assert.equal(visibleQueue(queue,'Review').length,1)
  assert.equal(visibleQueue(queue,'Overview','','at-risk').length,2)
})

test('automated and manual releases retain their actual coordinator and proof status',()=>{
  const items=['stale','reconcile','manual','verification','verified'].map(execution_state=>({
    kind:'project_task',item_type:'activity',execution_state,approved:true,next_owner:'manager',
  }))
  const queue=rows(items)
  assert.equal(visibleQueue(queue,'Overview','','failure').length,2)
  assert.equal(visibleQueue(queue,'Overview','','ready')[0].status,'Manual delivery required')
  assert.equal(visibleQueue(queue,'Overview','','for-me').length,4)
  assert.equal(rows(items,'studio','writer').some(r=>r.actionable),false)
})

test('ten independent projects preserve source identities, email work and inventory dispositions',()=>{
  const projects=Array.from({length:10},(_,i)=>({
    project_id:'site-'+i,project_name:'Site '+i,lanes:['manager','marketing'],designs:[],
    cards:[
      {kind:'page',id:'home',title:'Home',approved:true,execution_state:i===0?'verified':'qa'},
      {kind:'project_task',id:'mail',item_type:'activity',title:'Email',approved:true,execution_state:'email',email_activity:true},
      {kind:'project_task',id:'old',title:'Old',item_type:'legacy',review:{decision:'linked'}},
    ],
  }))
  const queue=buildQueue(projects,'manager','manager','2026-12-15')
  assert.equal(new Set(queue.map(r=>r.key)).size,30)
  assert.equal(visibleQueue(queue,'Overview').length,19)
  assert.equal(visibleQueue(queue,'Overview','','implementation').length,9)
  assert.equal(visibleQueue(queue,'Overview','','ready').length,10)
  assert.ok(visibleQueue(queue,'Reconcile').every(r=>r.status==='Linked to work'))
})

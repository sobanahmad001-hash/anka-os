import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildQueue} from './teamQueue.js'
import {specialistPrompts} from './teamAssistant.js'
import {attention,batchRows,contextText,focusOf,modelFor,queueSummary,runBatch} from './teamWorkshop.js'

const project={project_name:'Example',project_id:'a',lanes:['content','marketing'],
 cards:Array.from({length:30},(_,i)=>({id:'id'+i,kind:'page',title:'Service '+i,assignee:'me',copy_number:2,priority:i===3?'urgent':'normal'}))}
const queue=buildQueue([project],'studio','me')
const models=[{label:'example-mini',id:'small'},{label:'gpt-6.1-sol',id:'full'}]
test('project, evidence and model routing remain bounded',()=>{
 assert.equal(modelFor(models,'Hi'),'small')
 assert.equal(modelFor(models,'Campaign brief'),'full')
 assert.equal(modelFor([],''),'')
 assert.equal(modelFor(models.slice(0,1),'',true),'')
 assert.equal(modelFor(models,'',true),'full')
 assert.doesNotMatch(contextText({brand:{guide:'old text'},stale:true} ),/old text/)
 assert.match(contextText({knowledge:{summary:'approved',system:'Template'},page:{title:'Main',targets:[{query:'doors'}]}}),/doors.*Template.*approved/s)
 assert.match(specialistPrompts('studio','page')[0][1],/visitor/)
 assert.match(specialistPrompts('design','page')[0][1],/Figma/)
 assert.match(specialistPrompts('manager','page')[0][1],/milestone/)
 assert.match(specialistPrompts('studio','page',true,true)[0][1],/URL/)
 assert.equal(focusOf(queue[0],'studio')[0],'Website copy')
})
test('Today and page groups use existing queue priority, permissions and dependencies',()=>{
 const blocked={...queue[0],blocked:true,actionable:false,dependency:'Waiting'}
 const other={...queue[0],project:{project_id:'b'},card:{title:'Other account'}}
 assert.equal(attention(queue,'studio')[0].card.title,'Service 3')
 assert.equal(batchRows([blocked,other,...queue],'studio','a').length,30)
 assert.equal(batchRows([other,blocked],'design','a').length,0)
 assert.equal(batchRows(queue,'manager','a').length,0)
 assert.equal(batchRows([{...queue[0],review:true}],'manager','a').length,1)
 assert.equal(batchRows([{...queue[0],design:true}],'design','a').length,1)
 assert.doesNotMatch(JSON.stringify(queueSummary([other,...queue],'a')),/Other account/)
})
function fixture(){
 const log=[],jobs=[],replies=new Map(),stamp={copy_version:2}
 const args={rows:queue,mode:'studio',projectId:'a',readRows:()=>queue,active:()=>true,progress(){},
  call:async (name,{p_project,p_source,p_action,p_input})=>{
   assert.equal(p_project,'a')
   if(name==='sphere_card_context')return {page:{title:p_source,targets:[]}}
   assert.equal(name,'team_work_collaboration')
   log.push(p_action)
   if(p_action==='prepare'){
    assert.equal(p_input.model,'full')
    assert.deepEqual(p_input.stamp,stamp)
    assert.ok(p_input.body.includes(p_source))
    return {message_id:p_source,dispatch_request_id:p_input.id,organization_id:'o'}
   }
   assert.equal(p_action,'read')
   return {stamp,models,questions:replies.get(p_source)||[]}
  },
  run:async(body,scope)=>{
   assert.equal(scope.organizationId,'o')
   assert.equal(body.message_id,body.team_work.source_id)
   jobs.push(body)
   replies.set(body.message_id,[{message_id:body.message_id,answer:'Private suggestion',stamp}])
  }}
 return {args,log,jobs,replies}
}
test('30 page rehearsal produces only private, separately addressed suggestions',async()=>{
 const {args,log,jobs}=fixture()
 await runBatch(args)
 assert.equal(log.length,90)
 assert.equal(new Set(jobs.map(j=>j.dispatch_request_id)).size,30)
 assert.equal(new Set(jobs.map(j=>j.message_id)).size,30)
 assert.ok(log.every(k=>['read','prepare'].includes(k)))
})
test('cross-project, stale, paused or unsettled work cannot continue spending',async()=>{
 const {args,jobs,replies}=fixture()
 await assert.rejects(runBatch({...args,projectId:'b'}),/project/)
 await assert.rejects(runBatch({...args,rows:[queue[0],queue[0]]}),/project/)
 await assert.rejects(runBatch({...args,readRows:()=>[]}),/changed/)
 await assert.rejects(runBatch({...args,active:()=>false}),/stopped/)
 const first=queue[0].sourceId
 replies.set(first,[{message_id:'pending'}])
 await assert.rejects(runBatch(args),/outstanding/)
 replies.clear()
 await assert.rejects(runBatch({...args,call:async (name,input)=>name==='sphere_card_context'?{stale:true}:args.call(name,input)}),/changed/)
 assert.equal(jobs.length,0)
 await assert.rejects(runBatch({...args,active:()=>!jobs.length}),/stopped/)
 assert.equal(jobs.length,1)
})

test('manager creation and review use the same records and distinct batches',async()=>{
 const {managerWork}=await import('./teamWorkshop.js')
 const {workPrompts}=await import('./teamAssistant.js')
 const p={...project,lanes:['manager','content','marketing'],cards:[
  {...project.cards[0]}, {...project.cards[1],assignee:'writer'},
  {...project.cards[2],ready:true,assignee:'writer'},
  {...project.cards[3],dependency:{title:'Search plan'}},
 ]}
 const rows=buildQueue([p],'manager','me')
 const ids=items=>items.map(r=>r.sourceId).sort()
 assert.deepEqual(ids(managerWork(rows)),['id0','id3'])
 assert.deepEqual(ids(batchRows(rows,'studio','a')),['id0'])
 assert.deepEqual(ids(batchRows(rows,'manager','a')),['id2'])
 assert.equal(focusOf(rows.find(r=>r.sourceId==='id0'),'manager')[0],'Website copy')
 assert.equal(focusOf(rows.find(r=>r.sourceId==='id2'),'manager')[0],'Review')
 assert.deepEqual(batchRows(buildQueue([{...p,lanes:['manager']}],'manager','me'),'studio','a'),[])
 for(const fn of [workPrompts,specialistPrompts]){
  for(const kind of ['page','guideline_general','project_task']){
   const available=new Set(fn('manager',kind).map(([name])=>name))
   for(const [name] of fn('studio',kind))assert.ok(available.has(name),name)
  }
 }
})

test('one shared card is actionable for either manager and leaves both writing queues after approval',async()=>{
 const {managerWork}=await import('./teamWorkshop.js')
 const shared={...project.cards[0],assignee:null,shared_manager:true,next_owner:'first',next_owner_name:'First'}
 const rowsFor=(actor,card)=>buildQueue([{...project,lanes:['content','marketing','manager'],cards:[card]}],'manager',actor)
 for(const actor of ['first','second']){
  const rows=rowsFor(actor,shared)
  assert.equal(rows[0].owner,'Shared managers')
  assert.equal(rows[0].actionable,true)
  assert.equal(managerWork(rows).length,1)
  assert.equal(batchRows(rows,'studio','a').length,1)
  assert.equal(rowsFor(actor,{...shared,dependency:{title:'Discovery'}})[0].actionable,false)
  const submitted=rowsFor(actor,{...shared,ready:true,shared_manager:false})
  assert.equal(managerWork(submitted).length,0)
  assert.equal(submitted[0].review,true)
  const approved=rowsFor(actor,{...shared,shared_manager:false,approved:true,ready:true,execution_state:'verified'})
  assert.equal(approved[0].done,true)
  assert.equal(managerWork(approved).length,0)
  assert.equal(managerWork(rowsFor(actor,{...shared,assignee:'executive',shared_manager:false,next_owner:'executive'})).length,0)
 }
})

test('Astra handles creative work, research and files while Sol takes routine requests',()=>{
 const available=[...models,{label:'gpt-6.3-astra',id:'astra'}]
 for(const task of ['Hi','Create three brand directions','Review a Figma page','Write SEO copy','Summarize and rewrite this page'])
   assert.equal(modelFor(available,task),'astra')
 for(const task of ['Summarize the campaign','Format this copy','Run routine QA','Triage this page for batch review.','Check links\nReference data only: create a strategy'])
   assert.equal(modelFor(available,task),'full')
 assert.equal(modelFor(available,'Summarize this file',true),'astra')
 assert.equal(modelFor(available.slice(-1),'Proofread'),'astra')
})

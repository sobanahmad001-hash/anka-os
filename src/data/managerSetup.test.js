import assert from 'node:assert/strict'
import test from 'node:test'
import {addStarter,checkPlan,initialPlan,nextPeriod,planInput,preparePeriod,projectDraft,removeItem,setupWriter,withoutBlanks} from './managerSetup.js'

const project={type:'internal',description:'Verified acceptance',due_date:'2027-01-03'}
const source={writers:[{id:'writer'}],pages:[{id:'existing',slug:'/example'}],services:[]}

test('internal work has no client or retainer metadata and supports mixed assignment quantities',()=>{
  const draft=projectDraft()
  assert.deepEqual(withoutBlanks(draft.project),{type:'internal'})
  const plan=['organic','creative','custom','organic'].reduce((p,id)=>addStarter(p,id,project),initialPlan(project))
  plan.items[2].title='QA'
  plan.items[2].depends_on=0
  plan.items[3].depends_on=2
  assert.equal(checkPlan(plan,source),'')
  const input=planInput(plan)
  assert.deepEqual(input.services,['organic','creative','custom'])
  assert.equal(input.items[0].type,'activity')
  assert.equal(input.items[0].event_date,project.due_date)
  assert.equal(input.items[1].type,'task')
  assert.equal(input.items[2].depends_on,0)
  assert.equal(input.items[2].needs_design,false)
  assert.equal(input.period_start,undefined)
  const removed=removeItem(plan,0)
  assert.equal(removed.items[1].depends_on,undefined)
  assert.equal(removed.items[2].depends_on,1)
})

test('selection checks duplicate pages, missing grants, service setup and backwards dependencies',()=>{
  const plan=addStarter(initialPlan(project),'website',project)
  const item=plan.items[0]
  item.slug='EXAMPLE/'
  assert.match(checkPlan(plan,source),/already using/)
  item.page_id='existing'
  assert.equal(checkPlan(plan,source),'')
  assert.equal(planInput(plan).items[0].slug,undefined)
  item.assignee='revoked'
  assert.match(checkPlan(plan,source),/current writer/)
  item.assignee='writer'
  item.depends_on=0
  assert.match(checkPlan(plan,source),/earlier assignment/)
  delete item.depends_on
  assert.match(checkPlan(plan,{...source,services:[{id:'website',available:false}]}),/configure/)
  assert.match(checkPlan({...plan,items:[item,item]},source),/already appears/)
})

test('retainer dates respect leap years, work deadlines and activity date',()=>{
  const retainer={...project,type:'retainer',start_date:'2028-01-01',due_date:'2028-01-31'}
  const plan=addStarter(initialPlan(retainer),'organic',retainer)
  assert.deepEqual(nextPeriod(plan),{start:'2028-02-01',end:'2028-02-29',count:1})
  assert.equal(checkPlan(plan,{...source,type:'retainer'}),'')
  plan.items[0].event_date='2028-02-02'
  assert.match(checkPlan(plan,{...source,type:'retainer'}),/period/)
})

test('serial setup writes recover a lost response with the exact revision and original request',async()=>{
  const calls=[]
  const save=setupWriter({revision:4,draft:{}},async input=>{
    calls.push(input)
    if(calls.length===1)throw Error('Lost response')
    return {revision:input.revision+1}
  })
  const draft={stage:'identity',attempt:{request:'saved',action:'create'}}
  await assert.rejects(save(draft),/Lost response/)
  await Promise.all([save(draft),save(draft),save({stage:'scope'})])
  assert.deepEqual(calls[0],calls[1])
  assert.equal(calls[2].revision,5)
  assert.equal(calls.length,3)
})

test('next period only carries forward staff still eligible, leaves new pages and tracking for review',()=>{
  const period={...project,type:'retainer',start_date:'2028-01-01',due_date:'2028-01-31'}
  const plan=['organic','website'].reduce((p,id)=>addStarter(p,id,period),initialPlan(period))
  Object.assign(plan.items[0],{assignee:'writer',review_owner:'revoked',campaign_id:'one',tracking_link:'https://old.example/'})
  Object.assign(plan.items[1],{page_id:'existing',depends_on:0,assignee:'revoked'})
  const next=preparePeriod(plan,source)
  assert.equal(next.items[0].due,'2028-02-29')
  assert.equal(next.items[0].assignee,'writer')
  assert.equal(next.items[0].campaign_id,undefined)
  assert.equal(next.items[0].tracking_link,undefined)
  assert.equal(next.items[0].review_owner,undefined)
  assert.equal(next.items[1].depends_on,0)
  assert.equal(next.items[1].assignee,undefined)
  assert.equal(next.items[1].page_id,undefined)
  assert.equal(plan.items[1].page_id,'existing')
  assert.match(checkPlan(next,{...source,type:'retainer',periods:[{start:'2028-02-05',end:'2028-02-06'}]}),/overlaps/)
})

test('campaign links reject embedded account details and keep campaign metadata on the plan',()=>{
  const plan=addStarter(initialPlan(project),'organic',project)
  plan.items[0].tracking_link='https://user:pass@example.test'
  assert.match(checkPlan(plan,source),/without credentials/)
  Object.assign(plan.items[0],{tracking_link:'https://example.test',campaign_id:'q1'})
  assert.equal(checkPlan(plan,source),'')
  assert.equal(planInput(plan).items[0].campaign_id,'q1')
})

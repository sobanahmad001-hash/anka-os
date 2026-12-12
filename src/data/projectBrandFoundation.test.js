import test from 'node:test'
import assert from 'node:assert/strict'
import {foundationDestinations, isFoundationCard, startFoundationCard} from './projectBrandFoundation.js'

test('existing manual foundation cards and scoped records can be reopened', () => {
  assert.ok(isFoundationCard({key:'engagement_work_item:f', group:'Branding & Design', title:' Brand foundation '}))
  assert.ok(isFoundationCard({key:'project_task:f', group:'Project', title:'Brand foundation'}))
  assert.ok(isFoundationCard({key:'engagement_work_item:f', evidencePhase:'branding.positioning', title:'Our position'}))
  assert.ok(isFoundationCard({key:'engagement_work_item:f', brandKind:'brand_statement'}))
  assert.ok(!isFoundationCard({key:'page:f', title:'Brand foundation', group:'Branding & Design'}))
  assert.ok(!isFoundationCard({key:'engagement_work_item:f', group:'Marketing', title:'Brand foundation'}))
  assert.ok(!isFoundationCard({key:'project_task:f', group:'Content', title:'Brand foundation', evidencePhase:'website.content'}))
})

const service = {id:'svc',status:'planned',service_catalog:{department_id:'design',slug:'setup_design_brand_guidelines'}}
const stream = {id:'design',department_id:'design'}
const args = {project:{organization_id:'org',id:'project'},destination:{service,stream},requestId:'request',positioning:'Local expertise.'}

test('a new foundation uses a scoped branding service and its matching workstream', () => {
  assert.deepEqual(foundationDestinations({services:[service,{...service,id:'closed',status:'completed'}],
    workstreams:[{id:'sales',department_id:'sales'},stream]}), [{service,stream}])
  assert.deepEqual(foundationDestinations({}), [])
})

function fixture({rows=[], action='success'} = {}) {
  const calls=[],filters=[]
  const query={select(){return this},eq(k,v){filters.push([k,v]);return this},in(k,v){filters.push([k,v]);return this},is(){return this},
    then(resolve){return Promise.resolve({data:rows,error:null}).then(resolve)}}
  const client={from:()=>query,functions:{async invoke(name,{body}){
    calls.push({name,body});if(action==='deny')return {error:Error('Permission denied')}
    rows.push({deliverable_id:body.deliverableId,work_item_id:'real-work-id',work_items:{description:body.plan.brief}})
    if(action==='lost')throw Error('Response lost after save')
    return {data:{data:'real-work-id'}}
  }}}
  return {client,calls,filters}
}

test('a lost response and retry reopen one scoped Work card; saving a brief grants no approval', async () => {
  const f=fixture({action:'lost'})
  const saved=await startFoundationCard(f.client,args)
  assert.equal(saved.row.work_item_id,'real-work-id');assert.equal(saved.savedPositioning,true)
  const repeated=await startFoundationCard(f.client,args)
  assert.deepEqual(repeated.row,saved.row);assert.equal(f.calls.length,1)
  assert.deepEqual(f.calls[0].body.plan,{brandKind:'brand_statement',title:'Brand foundation',workstream:'design',
    brief:'Local expertise.',next:'Complete and review the brand foundation worksheet.',stage:'brief'})
  assert.ok(f.filters.some(([k,v])=>k==='project_id'&&v==='project'))
  assert.ok(f.filters.some(([k,v])=>k==='organization_id'&&v==='org'))
})

test('an ambiguous match or a denied creation leaves the original records intact', async () => {
  const ambiguous=fixture({rows:[{},{}]})
  await assert.rejects(startFoundationCard(ambiguous.client,args),/Several brand statements/)
  assert.equal(ambiguous.calls.length,0)
  const denied=fixture({action:'deny'})
  await assert.rejects(startFoundationCard(denied.client,args),/Permission denied/)
  assert.equal(denied.calls.length,1)
})

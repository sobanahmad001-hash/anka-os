import test from 'node:test'
import assert from 'node:assert/strict'
import {callPhone,callQueue,nextCallContact,freshCallDraft,prepareCallOutcome,restoreCallWorkspace,callWorkspaceKey,canResetOutcomeRequest} from './salesCalling.js'

const rows = [
  {id: 'b', name: 'B', details: {phone: '(212) 555-0123'}},
  {id: 'a', name: 'A', details: {}},
  {id: 'c', name: 'C', details: {phone: '+44 20 7946 0123'}},
]
test('queue preserves the displayed order and contacts without phones, excludes duplicates and archived records', () => {
  assert.deepEqual(callQueue([...rows, rows[0], {id:'hidden',archived:true}, {id:'company',kind:'company'}], rows[0]).map(r=>r.id), ['b','a','c'])
  assert.equal(callPhone(callQueue(rows, rows[0])[1].details.phone), '')
})
test('a contact outside the current page starts a single-contact queue', () => {
  assert.deepEqual(callQueue(rows, {id:'followup',name:'Follow-up'}).map(r=>r.id), ['followup'])
})
test('advancement neither wraps nor uses another contact save result', () => {
  assert.equal(nextCallContact(rows, 'b', 'b').id, 'a')
  assert.equal(nextCallContact(rows, 'b', 'c'), null)
  assert.equal(nextCallContact(rows, 'c'), null)
  assert.equal(nextCallContact(rows, 'missing'), null)
})
test('phone normalization accepts explicit international numbers and unambiguous US/CA formatting', () => {
  assert.equal(callPhone('(212) 555-0123'), '+12125550123')
  assert.equal(callPhone('1-212-555-0123'), '+12125550123')
  assert.equal(callPhone('0044 20 7946 0123'), '+442079460123')
  assert.equal(callPhone('212-555-0123 ext 5'), '')
  assert.equal(callPhone('442079460123'), '')
  assert.equal(callPhone('0125550123'), '')
  assert.equal(callPhone('10125550123'), '')
  assert.equal(callPhone('+00000'), '')
})
test('an uncertain save reuses its exact ID and immutable payload', () => {
  const draft={...freshCallDraft(),outcome:'Connected',notes:'Discussed next steps',activityId:'30000000-0000-0000-0000-000000000001'}
  const first=prepareCallOutcome('b',draft,()=> '40000000-0000-0000-0000-000000000001')
  const retry=prepareCallOutcome('b',{...draft,notes:'a later edit must not alter an uncertain request',pending:first},()=>{throw Error('Must not allocate another ID')})
  assert.deepEqual(retry,first)
  assert.equal(retry.call_activity_id,'30000000-0000-0000-0000-000000000001')
  assert.throws(()=>prepareCallOutcome('a',{...draft,pending:first},()=>''),/another contact/)
})
test('a rejected retry keeps its original request even after permissions change', () => {
  const draft={...freshCallDraft(),outcome:'Connected',notes:'Original outcome'}
  const pending=prepareCallOutcome('b',draft,()=> '40000000-0000-0000-0000-000000000005')
  for (const code of ['P0001','23505','PGRST301']) {
    assert.equal(canResetOutcomeRequest({code},false),true)
    assert.equal(canResetOutcomeRequest({code},true),false)
  }
  assert.equal(canResetOutcomeRequest({message:'Network connection lost'},false),false)
  assert.deepEqual(prepareCallOutcome('b',{...draft,pending},()=>{throw Error('Must keep the uncertain request ID')}),pending)
})
test('follow-up requirements and no-linked-call payload avoid creating a second Call', () => {
  assert.throws(()=>prepareCallOutcome('a',{...freshCallDraft(),outcome:'Callback requested',notes:'Tomorrow'},()=>''),/follow-up/)
  const payload=prepareCallOutcome('a',{...freshCallDraft(),outcome:'No answer',notes:'No answer on first attempt'},()=> 'request-2')
  assert.equal(payload.call_activity_id,null)
  assert.equal(payload.followup_due,null)
})
test('tab-scoped restore preserves uncertain requests and saved contact order across refresh', () => {
  const storedRows=rows.map((row,i)=>({...row,id:'10000000-0000-0000-0000-00000000000'+i}))
  const pending=prepareCallOutcome(storedRows[0].id,{...freshCallDraft(),outcome:'Busy',notes:'Line busy'},()=> '40000000-0000-0000-0000-000000000003')
  const restored=restoreCallWorkspace(JSON.stringify({version:1,queue:storedRows,currentId:storedRows[0].id,label:'HVAC · page 2',drafts:{[storedRows[0].id]:{...freshCallDraft(),notes:'Line busy',outcome:'Busy',pending}}}))
  assert.deepEqual(restored.queue.map(r=>r.id),storedRows.map(r=>r.id))
  assert.equal(restored.drafts[storedRows[0].id].pending.entry_id,'40000000-0000-0000-0000-000000000003')
  assert.notEqual(callWorkspaceKey('org','agent-a'),callWorkspaceKey('org','agent-b'))
  assert.equal(restoreCallWorkspace('{broken'),null)
  assert.equal(restoreCallWorkspace(JSON.stringify({version:1,queue:rows,currentId:'outside'})),null)
})
test('pending dial identity survives refresh', () => {
  const target='10000000-0000-0000-0000-000000000001', dialRequest='40000000-0000-0000-0000-000000000006'
  const restored=restoreCallWorkspace(JSON.stringify({version:1,queue:[{id:target,name:'Contact'}],currentId:target,drafts:{[target]:{...freshCallDraft(),dialRequest}}}))
  assert.equal(restored.drafts[target].dialRequest,dialRequest)
})
test('restored uncertain requests discard unexpected fields and block corrupted request IDs', () => {
  const target='10000000-0000-0000-0000-000000000001'
  const pending=prepareCallOutcome(target,{...freshCallDraft(),outcome:'Busy',notes:'Line busy'},()=> '40000000-0000-0000-0000-000000000004')
  const data={version:1,queue:[{id:target,name:'Contact',details:{}}],currentId:target,drafts:{[target]:{...freshCallDraft(),notes:'Line busy',outcome:'Busy',pending:{...pending,organization_id:'unexpected'}}}}
  const valid=restoreCallWorkspace(JSON.stringify(data))
  assert.deepEqual(valid.drafts[target].pending,pending)
  data.drafts[target].pending.entry_id='corrupted'
  const invalid=restoreCallWorkspace(JSON.stringify(data))
  assert.equal(invalid.drafts[target].invalidPending,true)
  assert.throws(()=>prepareCallOutcome(target,invalid.drafts[target],()=> 'a-new-id'),/could not be restored/)
})

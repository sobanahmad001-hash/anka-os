import test from 'node:test'
import assert from 'node:assert/strict'
import {auditBrief,industryFor} from './salesAudit.js'

test('sales audit uses evidence to select questions and skips closed follow-ups',()=>{
  const tasks=[{title:'Closed',completed_at:'2026-01-02'},{title:'Callback'}]
  const hvac=auditBrief(industryFor('HVAC'),null,'Weekend repairs and installation quotes',[],tasks)
  assert.deepEqual(hvac.topics.map(t=>t.title),['After-hours calls','Estimate follow-up'])
  assert.equal(hvac.next.title,'Callback')
  const realty=auditBrief(industryFor('U.S. Real Estate'),null,'',[],[],{evidence:[{text:'Seller valuation'}]})
  assert.equal(realty.topics[0].title,'Seller enquiries')
  assert.equal(industryFor('unknown'),'')
})

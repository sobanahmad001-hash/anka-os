import test from 'node:test'
import assert from 'node:assert/strict'
import {serviceStarter} from './servicePlanStarters.js'
import {normalizeExecutionSteps} from './pipelineExecutionDefinitionsRepository.js'
import {normalizePipelineTemplateVersion} from './pipelineTemplatesRepository.js'

const names = {
 design:['Brand guidelines','Design handoff'],
 content:['Structure and page inventory','Keyword research','Page keyword mapping','Blog article','Email copy','Social post copy'],
 development:['Functional QA','Responsive QA'],
 marketing:['Social calendar'],
}
test('each missing plan uses only its own active service and requires review',()=>{
 const slugs=new Set()
 for(const [department_id,items] of Object.entries(names)) for(const name of items){
  const service={name,department_id,id:crypto.randomUUID(),is_active:true}
  const {preset,steps}=serviceStarter(service)
  assert.deepEqual(normalizePipelineTemplateVersion(preset).serviceIds,[service.id])
  slugs.add(preset.slug)
  assert.deepEqual(normalizeExecutionSteps(steps),steps)
  assert.deepEqual(steps.map(s=>s.kind),['human','approval_gate'])
  assert.ok(steps.every(s=>s.department_id===department_id&&s.service_id===service.id))
  assert.deepEqual(steps[1].depends_on,[steps[0].key])
  assert.equal(serviceStarter({...service,is_active:false}),null)
  assert.equal(serviceStarter({...service,department_id:'wrong'}),null)
 }
 assert.equal(slugs.size,11)
 assert.equal(serviceStarter({name:'Website page build',department_id:'development',is_active:true}),null)
})

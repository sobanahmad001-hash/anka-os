import test from 'node:test'
import assert from 'node:assert/strict'
import {moodboardJobMatches, moodboardImageStudio} from './moodboardImageScope.js'

const scope = {organizationId:'org', engagementId:'eng', briefId:'brief', versions:[{id:'v1', creative_brief_id:'brief', organization_id:'org'}]}
const job = {id:'job', operation_key:'operation', request:{organization_id:'org', context:{kind:'engagement', id:'eng'}, creative_brief_version_id:'v1'}}
test('Mood board requires exact organization, engagement and card brief version', () => {
  assert.equal(moodboardJobMatches(job, scope), true)
  for (const request of [
    {...job.request, organization_id:'other'}, {...job.request, context:{kind:'private',id:'eng'}},
    {...job.request, context:{kind:'engagement',id:'other'}}, {...job.request, creative_brief_version_id:'another-card'},
  ]) assert.equal(moodboardJobMatches({...job,request}, scope), false)
})
test('history keeps pagination while hiding other cards and provider choices stay image-only', async () => {
  const next = {id:'cursor'}
  const studio = moodboardImageStudio({
    listMediaGenerations:async()=>({items:[job,{...job,request:{...job.request,creative_brief_version_id:'other'}}],next}),
    listMediaChoices:async()=>({choices:[
      {kind:'image',selection:{provider:'higgsfield'}}, {kind:'video',selection:{provider:'higgsfield'}}, {kind:'image',selection:{provider:'openai'}},
    ]}),
  },scope)
  assert.deepEqual(await studio.listMediaGenerations({}),{items:[job],next})
  assert.equal((await studio.listMediaChoices({})).choices.length,1)
})
test('recovery preserves operation without making another provider submission', async () => {
  let submissions=0
  const studio=moodboardImageStudio({generateMediaRequest:async()=>{submissions++;return job},recoverMediaGeneration:async input=>{assert.equal(input.operation_key,'operation');return job}},scope)
  assert.equal((await studio.generateMediaRequest({creative_brief_id:'brief',selection:{...job.request,provider:'higgsfield',output_count:1}})).id,'job')
  assert.equal((await studio.recoverMediaGeneration({operation_key:'operation'})).id,'job')
  assert.equal(submissions,1)
})

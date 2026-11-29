import test from 'node:test'
import assert from 'node:assert/strict'
import {groupPipelineCards, recordedNextAction} from './projectWorkPipeline.js'

test('current Work evidence is placed by its persisted phase and page inventory stays distinct',()=>{
  const a={key:'engagement_work_item:a',group:'Project',evidencePhase:'branding.identity',status:'done'}
  const b={key:'page:b',group:'Website',status:'existing'}
  const c={key:'project_task:c',group:'Project',evidencePhase:'unknown',status:'open'}
  const {byPhase,byService}=groupPipelineCards([a,b,c])
  assert.deepEqual(byPhase.get('branding.identity'),[a])
  assert.deepEqual(byService.get('Website'),[b])
  assert.deepEqual(byService.get('Project'),[c])
  assert.equal(byPhase.size,1)
})

test('page next action follows the last saved review and preserves its wording',()=>{
  assert.equal(recordedNextAction('Next action: Old\r\nFinding: reviewed\r\nNext action: Keep monitoring.\r\nEvidence: checked.'),'Keep monitoring.')
  assert.equal(recordedNextAction('A next action: buried in prose.'),'')
})

test('manual SEO coverage requires the latest dated decision and exact audited URL',async()=>{
  const {latestManualSeoReview,displayPageTitle}=await import('./projectWorkPipeline.js')
  const url='https://fixture.test/about/'
  const section=(day,decision,target=url)=>'SEO sign-off · '+day+' November 2026 · Private Atlas 1.1.1\nDecision: '+decision+'\nURL: '+target
  const pass=section(29,'Passed for the reviewed title, description, image alternatives and technical checks. This retest supersedes the earlier Needs revision decision for that scope.')
  assert.equal(latestManualSeoReview(pass,url).passed,true)
  assert.equal(latestManualSeoReview(pass,'https://fixture.test/').passed,false)
  assert.equal(latestManualSeoReview(pass+'\n'+section(30,'Needs revision'),url).passed,false)
  assert.equal(latestManualSeoReview(section(30,'Needs revision')+'\n'+pass,url).passed,false)
  assert.equal(latestManualSeoReview('Undated impression',url),null)
  assert.equal(displayPageTitle('Raahbaan &#8211; Buyer &amp; Seller'),'Raahbaan – Buyer & Seller')
})

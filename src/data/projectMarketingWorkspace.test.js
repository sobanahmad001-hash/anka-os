import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {projectMarketingAccess,campaignMilestones,marketingWorkSummary} from './projectMarketingWorkspace.js'
test('Marketing setup distinguishes absent engagement, planned service and active scoped service',()=>{
 assert.equal(projectMarketingAccess({}).ready,false)
 const workspace={engagement:{id:'e'},services:[{status:'planned',service_catalog:{department_id:'marketing'}}]}
 assert.match(projectMarketingAccess(workspace).message,/planned/)
 workspace.services[0].status='active';assert.equal(projectMarketingAccess(workspace).ready,true)
 workspace.services[0].service_catalog.department_id='website';assert.equal(projectMarketingAccess(workspace).ready,false)
})
test('Campaign milestones retain separate same-day originals and exclude other campaigns',()=>{
 const activities=['blog','reel','email'].map(record_id=>({record_id,title:record_id,campaign_id:'c',publish_date:'2026-11-03',draft_deadline:'2026-11-02',status:'planned'}))
 const milestones=campaignMilestones({id:'c',starts_on:'2026-11-01',ends_on:'2026-11-30'},[...activities,{record_id:'other',campaign_id:'other',publish_date:'2026-11-03'}])
 assert.equal(milestones.length,8);assert.equal(milestones.filter(m=>m.date==='2026-11-03').length,3)
 assert.equal(milestones.find(m=>m.id==='reel:publish').card,activities[1])
 assert.deepEqual(marketingWorkSummary(activities),{total:3,scheduled:3,unscheduled:0,outstanding:3})
})
test('Project entry mounts unified Marketing even without services and retains delivery tools',()=>{
 const source=readFileSync(new URL('../apps/ProjectEngagementWorkspace.jsx',import.meta.url),'utf8')
 assert.match(source,/<ProjectMarketingWorkspace /)
 assert.doesNotMatch(source,/WORK_TABS\.filter/)
 assert.match(source,/Service delivery tools/)
 const entry=readFileSync(new URL('../components/ProjectMarketingWorkspace.jsx',import.meta.url),'utf8')
 assert.match(entry,/:\s*'overview'/);assert.match(entry,/actorId=\{actorId\}/)
})

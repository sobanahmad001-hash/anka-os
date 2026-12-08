import test from 'node:test'
import assert from 'node:assert/strict'
import {mapActivityColumns,normalizeActivity,previewActivities,activityCalendarView,outstandingCampaign} from './marketingActivities.js'
import {parseImportCsv} from './projectSpreadsheetSource.js'
import {createMarketingActivityRepository} from './marketingActivityRepository.js'
const campaign={id:'campaign-a',name:'Listing launch'}
const inputs=[{key:'blog-one',title:'Article',channel:'content',publish_date:'2026-11-03',campaign_id:campaign.id},{key:'social-one',title:'Instagram post',channel:'social',platform:'Instagram',publish_date:'2026-11-03',campaign_id:campaign.id}]
test('November 3 activities share canonical identities across master, channel and campaign views',()=>{
 const preview=previewActivities(inputs,[],[campaign]);assert.deepEqual(preview.map(x=>x.status),['New','New'])
 const entries=preview.map((x,i)=>({...x.row,id:String(i),activityChannel:x.row.channel,campaignId:x.row.campaign_id,calendarState:'planned'}))
 assert.equal(activityCalendarView(entries).length,2);assert.equal(activityCalendarView(entries,{calendar:'content'}).length,1)
 assert.equal(activityCalendarView(entries,{campaign:campaign.id}).length,2)
 entries[0].title='Changed once';assert.equal(activityCalendarView(entries,{campaign:campaign.id})[0].title,'Changed once')
 assert.equal(outstandingCampaign(entries,campaign.id),2)
})
test('CSV mapping and reimport classify New, Updates, Unchanged and ambiguity without day-based deduplication',()=>{
 const sheet=parseImportCsv(new TextEncoder().encode('Activity ID,Title,Channel,Publish date\nblog-one,Article,Content,2026-11-03\n')).sheets[0]
 assert.deepEqual(mapActivityColumns(sheet.rows[0].cells).mapping,{key:0,title:1,channel:2,publish_date:3})
 const existing=inputs.map((x,i)=>({...normalizeActivity(x),record_kind:'engagement_work_item',record_id:String(i),row_version:2,metadata_version:1}))
 assert.deepEqual(previewActivities(inputs,existing,[campaign]).map(x=>x.status),['Unchanged','Unchanged'])
 assert.equal(previewActivities([{...inputs[0],publish_date:'2026-12-03'}],existing,[campaign])[0].status,'Updates')
 assert.equal(previewActivities([{...inputs[0],key:'other'}],existing,[campaign])[0].status,'Needs clarification')
 assert.equal(previewActivities([inputs[0],inputs[0]],[],[campaign])[1].status,'Needs clarification')
 assert.equal(previewActivities([{title:'Ambiguous',channel:'email',publish_date:'11/03/26'}])[0].status,'Needs clarification')
})
test('context defaults, exact cards, platform requirements and draft deadline validation',()=>{
 assert.equal(previewActivities([{key:'email',title:'Email'}],[],[campaign],{channel:'email',campaign_id:campaign.id})[0].status,'New')
 assert.throws(()=>normalizeActivity({...inputs[0],draft_deadline:'2026-11-04'}),/deadline/)
 assert.throws(()=>normalizeActivity({...inputs[1],platform:''}),/platform/)
 assert.equal(previewActivities([{...inputs[0],record_kind:'project_task',record_id:'foreign'}],[],[campaign])[0].status,'Needs clarification')
 assert.equal(mapActivityColumns(['Title','Subject']).issues.length,1)
})
test('repository uses authenticated server write lane and rejects a foreign response',async()=>{
 let sent;const scope={organizationId:'org',projectId:'p',engagementId:'e'}
 const client={functions:{invoke:async(name,input)=>{sent={name,...input};return {data:{data:{organization_id:'org',project_id:'p',request_id:'request'}}}}}}
 const repo=createMarketingActivityRepository(client,scope)
 await repo.save('request',inputs);assert.equal(sent.name,'work-items');assert.equal(sent.body.action,'marketing_activity_batch');assert.equal(sent.body.projectId,'p');assert.equal(sent.body.requestId,'request')
 client.functions.invoke=async()=>({data:{data:{organization_id:'org',project_id:'foreign',request_id:'request'}}})
 await assert.rejects(repo.save('request',inputs),/scope changed/)
})

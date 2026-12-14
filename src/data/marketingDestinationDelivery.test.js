import assert from 'node:assert/strict'
import test from 'node:test'
import {activityCreativeHref,deliveryLabel,localDeliveryTime,projectCalendarHref} from './marketingDestinationDelivery.js'
import {scheduleFacebook,verifyPageToken} from '../../supabase/functions/marketing-delivery/facebook.js'

test('calendar and Workshop resume the same project and selected activity',()=>{
  const url=new URL(activityCreativeHref('project-a','project_task','record-b'),'https://anka.example')
  assert.equal(url.pathname,'/sphere/workspace/projects/project-a')
  assert.equal(url.searchParams.get('fromActivity'),'record-b')
  assert.equal(url.searchParams.get('fromActivityKind'),'project_task')
  assert.equal(url.searchParams.get('designBranch'),'marketing')
  assert.match(projectCalendarHref('project-a'),/marketingView=calendar/)
  const calendar=new URL(projectCalendarHref('project-a','project_task','record-b'),'https://anka.example')
  assert.equal(calendar.searchParams.get('deliveryKind'),'project_task')
  assert.equal(calendar.searchParams.get('deliveryCard'),'record-b')
  assert.throws(()=>activityCreativeHref('project-a','page','record-b'))
})
test('day-of review and a provider schedule have distinct calendar states',()=>{
  const due='2026-07-01T16:00:00Z'
  assert.equal(localDeliveryTime(due,'Europe/London'),'2026-07-01T17:00')
  assert.equal(deliveryLabel({state:'planned',mode:'review',due_at:due},Date.parse(due)),'Due for review')
  assert.equal(deliveryLabel({state:'scheduled'}),'Scheduled on Facebook')
  assert.equal(deliveryLabel({state:'submitted'}),'Submitted to Facebook')
})
test('analytics credentials, wrong Page and expired grants cannot enable Facebook publishing',()=>{
  const valid={is_valid:true,app_id:'123',type:'PAGE',scopes:['pages_read_engagement','pages_manage_posts'],granular_scopes:[{scope:'pages_manage_posts',target_ids:['456']}]}
  const identity={id:'456',name:'Fixture'}, scope={appId:'123',pageId:'456',now:Date.now()}
  assert.equal(verifyPageToken(valid,identity,scope),'Fixture')
  for(const invalid of [{...valid,scopes:['read_insights']},{...valid,type:'USER'},{...valid,app_id:'999'},{...valid,granular_scopes:[{scope:'pages_manage_posts',target_ids:['888']}]},{...valid,expires_at:1}])assert.throws(()=>verifyPageToken(invalid,identity,scope))
})
const post={pageId:'456',token:'fixture-only',caption:'Reviewed copy',dueAt:'2026-12-18T16:00:00Z',image:null}
test('native scheduling and immediate day-of review submit the selected operation exactly once',async()=>{
  for(const photo of [false,true])for(const publishNow of [false,true]){
    let calls=0
    const image=photo?new Blob(['approved image'],{type:'image/png'}):null
    const r=await scheduleFacebook({...post,publishNow,image},{graphVersion:'v24.0',fetcher:async(url,options)=>{
      calls++;assert.equal(url,'https://graph.facebook.com/v24.0/456/'+(photo?'photos':'feed'))
      assert.equal(options.body.get('published'),String(publishNow))
      assert.equal(options.body.get('scheduled_publish_time'),publishNow?null:String(Date.parse(post.dueAt)/1000))
      assert.equal(options.body.get(photo?'caption':'message'),post.caption)
      if(photo)assert.equal(await options.body.get('source').text(),'approved image')
      return Response.json({id:'456_777'})
    }})
    assert.equal(calls,1);assert.equal(r.state,publishNow?'submitted':'scheduled');assert.equal(r.remoteId,'456_777')
  }
})
test('uncertain provider outcomes never trigger a second submission',async()=>{
  for(const [fetcher,expected] of [[async()=>{throw Error('lost response')},'unknown'],[async()=>Response.json({error:{code:2}},{status:503}),'unknown'],[async()=>Response.json({error:{code:2,is_transient:true}},{status:400}),'unknown'],[async()=>Response.json({error:{code:100}},{status:400}),'planned'],[async()=>Response.json({}),'unknown']]) {
    let calls=0
    const r=await scheduleFacebook(post,{graphVersion:'v24.0',fetcher(...args){calls++;return fetcher(...args)}})
    assert.equal(calls,1);assert.equal(r.state,expected)
  }
})

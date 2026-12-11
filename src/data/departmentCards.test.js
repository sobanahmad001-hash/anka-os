import assert from 'node:assert/strict'
import test from 'node:test'
import {departmentCards,cardDestination} from './departmentCards.js'
import {saveWorkshopReply} from './workshopCardDraft.js'

test('planning project shows three inactive departments and preserves both imported pages',()=>{
 const rows=['Homepage','CCTV Installation Birmingham'].map((title,i)=>({title,key:'page:'+i,group:'Website',page:{path:i?'/cctv/':'/'}}))
 for(const [dept,count] of [['branding',7],['website',6],['marketing',5]]){
   const view=departmentCards(dept,rows)
   assert.equal(view.active,false)
   assert.equal(view.starters.length,count)
   assert.equal(view.records.length,dept==='website'?2:0)
 }
 assert.match(cardDestination('p','page:1',true),/cardKind=page&cardId=1/)
})
test('saved work wins over starter cards and cross-department evidence takes precedence',()=>{
 const row={key:'engagement_work_item:123',title:'Mood board',group:'Website',evidencePhase:'branding.identity',brandKind:'mood_board'}
 const view=departmentCards('branding',[row,row],[{status:'active',service_catalog:{department_id:'design'}}])
 assert.equal(view.active,true)
 assert.deepEqual(view.records,[row])
 assert.equal(view.starters.length,6)
 assert.equal(departmentCards('website',[row]).records.length,0)
})
test('Workshop saves only to the selected card, verifies the exact draft and reuses the reply ID',async()=>{
 const target={key:'page:home',title:'Home',org:'o',project:'p'},scope={organizationId:'o',projectId:'p'}
 const answer={role:'assistant',body:'Exact copy',id:'reply',evidence:{action:'ai_reply'},project_id:'p',organization_id:'o'}
 const saved=new Set()
 const client={async rpc(op,p){
  if(op==='work_content_version')return {data:{id:p.p_id,body:'Exact copy'}}
  assert.equal(op,'save_hybrid_work_draft')
  assert.equal(p.p_card_id,'home')
  assert.equal(p.p_previous,null)
  saved.add(p.p_request)
  return {data:{project_id:'p',organization_id:'o',card_kind:'page',card_id:'home',version_id:p.p_request,state:'draft'}}
 }}
 await saveWorkshopReply(client,scope,null,answer)
 await assert.rejects(saveWorkshopReply(client,scope,target,{...answer,project_id:'other'}))
 await assert.rejects(saveWorkshopReply(client,scope,target,{...answer,role:'user'}))
 assert.equal(saved.size,0)
 for(let i=0;i<2;i++)await saveWorkshopReply(client,scope,target,answer)
 assert.deepEqual([...saved],['reply'])
 await assert.rejects(saveWorkshopReply(client,scope,target,{...answer,body:'different'}),/verified/)
})

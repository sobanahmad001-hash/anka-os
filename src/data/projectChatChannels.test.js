import test from 'node:test'
import assert from 'node:assert/strict'
import {projectChatChannelKey,projectChatCardPath,selectedProjectChatCard,resolveProjectChatCardPath} from './projectChatChannels.js'
const detail={kind:'engagement_work_item',project:{id:'project',organization_id:'org'},record:{id:'home',project_id:'project',organization_id:'org',department_id:'development'}}
test('multiple cards route to the same owning channel without card conversations',()=>{
 const one=new URL(projectChatCardPath(detail),'https://example.test')
 const two=new URL(projectChatCardPath({...detail,record:{...detail.record,id:'about'}}),'https://example.test')
 assert.equal(one.searchParams.get('channel'),'website')
 assert.equal(two.searchParams.get('channel'),'website')
 assert.notEqual(one.searchParams.get('cardId'),two.searchParams.get('cardId'))
 assert.equal(projectChatChannelKey('org','project','website'),'org:project:website')
 assert.notEqual(projectChatChannelKey('org','other','website'),projectChatChannelKey('org','project','website'))
})
test('unknown ownership uses Project; cross-project card is rejected',()=>{
 assert.match(projectChatCardPath({...detail,record:{...detail.record,department_id:'unknown'}}),/channel=project/)
 assert.throws(()=>projectChatCardPath({...detail,record:{...detail.record,project_id:'other'}}),/scope mismatch/)
 assert.throws(()=>selectedProjectChatCard([{...detail.record,kind:detail.kind}],{organizationId:'org',projectId:'other'},{cardKind:detail.kind,cardId:'home'}),/unavailable/)
})

test('canonical Website binding routes an unassigned card without title inference or cross-kind matching',async()=>{
 const unassigned={...detail,record:{...detail.record,department_id:null,title:'Website-looking title'}}
 const calls=[]
 const client={rpc(name,args){calls.push({name,args});return {abortSignal:async()=>({data:{total:2,items:args.p_offset===0?[{work:[{kind:'project_task',id:'home'}]}]:[{work:[{kind:'engagement_work_item',id:'home'}]}]}})}}}
 assert.match(await resolveProjectChatCardPath(client,unassigned),/channel=website/)
 assert.deepEqual(calls.map(c=>c.args),[{p_org:'org',p_project:'project',p_offset:0},{p_org:'org',p_project:'project',p_offset:1}])
 const empty={rpc:()=>({abortSignal:async()=>({data:{total:0,items:[]}})})}
 assert.match(await resolveProjectChatCardPath(empty,unassigned),/channel=project/)
 const controller=new AbortController();controller.abort()
 await assert.rejects(resolveProjectChatCardPath(client,unassigned,{signal:controller.signal}),{name:'AbortError'})
 await assert.rejects(resolveProjectChatCardPath(client,{...unassigned,project:{id:'other',organization_id:'org'}}),/scope mismatch/)
 for(const department_id of ['web','website','development'])assert.match(projectChatCardPath({...detail,record:{...detail.record,department_id}}),/channel=website/)
})

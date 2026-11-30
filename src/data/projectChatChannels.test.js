import test from 'node:test'
import assert from 'node:assert/strict'
import {projectChatChannelKey,projectChatCardPath,selectedProjectChatCard} from './projectChatChannels.js'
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

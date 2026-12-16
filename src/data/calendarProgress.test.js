import test from 'node:test'
import assert from 'node:assert/strict'
import {calendarProgress,readBriefStages} from './calendarProgress.js'

test('calendar brief progress remains scoped to project, source kind and ID',async()=>{
  const client={rpc(name,args) {
    assert.equal(name,'project_role_work')
    assert.deepEqual(args,{p_project:'project',p_action:'list'})
    return {data:[
      {kind:'engagement_work_item',id:'same',status:'In design'},
      {kind:'project_task',id:'same',status:'Writing'},
      {kind:'page',id:'same',status:'Writing'},
      {kind:'project_task',id:'unstarted',status:'Open'}
    ]}
  }}
  const stages=await readBriefStages(client,'project')
  assert.deepEqual(stages,{'engagement_work_item:same':'In design','project_task:same':'Writing'})
  assert.equal(calendarProgress('not_started',stages['engagement_work_item:same']),'in_design')
  assert.equal(calendarProgress('ready',stages['project_task:same']),'writing')
  assert.equal(calendarProgress('in_progress','Reviewed'),'reviewed')
  assert.equal(calendarProgress('in_progress','Changes requested'),'changes_requested')
  assert.equal(calendarProgress('not_started',undefined),'not_started')
  for(const status of ['blocked','done','cancelled','on_hold','ready_for_review'])
    assert.equal(calendarProgress(status,'In design'),status)
  assert.deepEqual(await readBriefStages({rpc:()=>({error:{code:'42501'}})},'project'),{})
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readHomepageJob} from './homepageFigmaSource.js'
import {homepageProject, homepageFile, homepageCard} from './homepageFigmaExports.js'

const project = {id:homepageProject, owner_id:'fixture-owner', organization_id:'8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'}
const page = '974cc88a-f8a6-4b57-9989-9ca544e9fb87'
function fixture() {
  const design = {
    schema:'website_page_design_proposal', schema_version:1, status:'pending_review',
    proposal:{content:{title:'Fixture only'}}, payload_checksum:'fixture-checksum',
    scope:{organization_id:project.organization_id, project_id:project.id, page_id:page, work_item_id:homepageCard},
    sources:{
      research:{reply_id:'8077d2d5-dc01-4eda-a988-8494cc5e6c92',run_id:'7b385713-a5ac-4700-bdad-cdb1f6e07156'},
      moodboard:{figma_file_key:homepageFile,figma_node_id:'223:4',version_id:'a471f60e-25ed-4c99-be5b-6ead037e092a',approval_id:'62fe802e-525a-4ffb-8068-f2c3ea5b207d'},
    },
  }
  const client = {rpc: async(name,args)=>{
    assert.equal(name,'read_website_page_design')
    assert.deepEqual(args,{p_org:project.organization_id,p_project:project.id,p_page:page})
    return {data:[{id:'fixture-reply',evidence:{design,ai_run_id:'fixture-run',request_id:'fixture-request'}}]}
  }}
  return {design,client}
}
test('Homepage renderer uses the saved Website reply as its immutable version',async()=>{
  const {design,client}=fixture()
  assert.deepEqual(await readHomepageJob(client,project),{versionId:'fixture-reply',ownerId:project.owner_id,proposal:design.proposal})
})
test('Homepage renderer rejects wrong card, research, board or failed design',async()=>{
  for(const change of [
    d=>{d.scope.work_item_id='another-card'},
    d=>{d.sources.research.run_id='another-run'},
    d=>{d.sources.moodboard.figma_node_id='92:2'},
    d=>{d.status='failed_validation'},
  ]){
    const {design,client}=fixture()
    change(design)
    await assert.rejects(readHomepageJob(client,project),/saved Website design/)
  }
})

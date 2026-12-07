import test from 'node:test'
import assert from 'node:assert/strict'
import {websiteDestination,websiteView} from './websiteWorkspaceNavigation.js'

test('Website routes preserve legacy card and setup links and default to its chat',()=>{
 const read=query=>{const params=new URLSearchParams(query);return websiteView(params.get('tab'),params)}
 assert.equal(read('tab=website-work'),'chat')
 assert.equal(read('tab=website-work&websiteSetup=wordpress'),'connectors')
 assert.equal(read('tab=website-work&page=page-id'),'inventory')
 assert.equal(read('tab=website-work&websiteInventory=manage'),'inventory')
 assert.equal(read('tab=project-chat&channel=website'),'chat')
 assert.equal(read('tab=work&pipelineCard=page:sample&websiteView=structure'),'structure')
 assert.equal(read('tab=work&pipelineCard=page:sample'),'pages')
 assert.equal(read('tab=project-chat&channel=marketing'),null)
 for(const view of ['chat','structure','pages','connectors']){
  const route=websiteDestination(view)
  assert.equal(route.tab,'website-work')
  assert.equal(route.pipelineCard,null)
  assert.equal(route.websiteSetup,null)
  assert.equal(route.websiteView,view)
 }
})

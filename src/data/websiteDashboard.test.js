import test from 'node:test'
import assert from 'node:assert/strict'
import {categoryGroups,inventoryHierarchy} from './websiteDashboard.js'
import {websiteView,websiteDestination} from './websiteWorkspaceNavigation.js'

test('saved root wins and URL children group under their nearest landing page',()=>{
 const pages=['/','/design/','/design/logo/','/design/web/','/services/seo/'].map((path,i)=>({id:String(i),path,title:path}))
 const plan={placements:{3:''}}
 const {rows}=inventoryHierarchy(pages,plan)
 assert.deepEqual(rows.map(r=>r.parent),['','','1','','path:/services'])
 assert.deepEqual(categoryGroups(pages,plan).flatMap(g=>g.pages.map(p=>p.id)).sort(),pages.map(p=>p.id))
})
test('each dashboard can be opened directly',()=>{
 for(const view of ['structure','keywords','pages','design-queue','onpage','technical','wordpress']){
  const route=websiteDestination(view)
  assert.equal(websiteView(route.tab,new URLSearchParams(Object.entries(route).filter(([,v])=>v!=null))),view)
 }
})

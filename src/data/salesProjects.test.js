import test from 'node:test'
import assert from 'node:assert/strict'
import {campaignView,projectMetrics,parseCampaigns} from './salesProjects.js'
import {focusRows,nextInList} from './salesFocus.js'
const project={business:'orb',campaigns:['North','West'],status:'ready'}
const row={owner_id:'rep',details:{phone:'2145550101'},name:'Sample',meetings:[],tasks:[]}
const board={rows:['a','b','c','d'].map(id=>({...row,id,owner_id:id==='d'?'other':'rep'})),
 signals:['a','b','c','d'].map(contact=>({contact,campaign:'North',pipeline:contact==='c'?'sphere':'orb'})).concat({contact:'b',campaign:'West',pipeline:'orb'})}
test('project opens the right business and campaign, keeps ownership through next',()=>{
 const view=campaignView(project,'North')
 assert.deepEqual(focusRows(board,view,1,'rep',false).map(x=>x.id).sort(),['a','b'])
 assert.equal(nextInList(board,view,1,'rep',false,'a').id,'b')
 assert.equal(campaignView(project,'Other'),null)
 assert.equal(campaignView({...project,status:'paused'},'North'),null)
})
test('contact counts are distinct within the project, per viewer',()=>{
 assert.equal(projectMetrics(project,board,'rep',false).contacts,2)
 assert.equal(projectMetrics(project,board,'mgr',true).contacts,3)
 assert.equal(projectMetrics(project,null,'mgr',true),null)
})
test('keep campaign labels intact',()=>{
 assert.deepEqual(parseCampaigns('  City, West\nSouth \n\n'),['City, West','South'])
})

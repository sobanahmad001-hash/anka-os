import test from 'node:test'
import assert from 'node:assert/strict'
import {journey,managerIntent,workSuggestion,requestedCard,proposedCommand} from './managerFlow.js'

function sample(){
 const home={kind:'page',id:'home',title:'Homepage',version:'a',copy:true,ready:true,requiresDesign:true,page:{mode:'targets',targets:[{}]}}
 return {revision:9,active:{tracks:['website','organic'],models:['home']},decisions:{1:{},2:{},3:{brand:'same'}},brand:'same',
  draft:{},cards:[home,{kind:'page',id:'about',title:'About Us',page:{mode:'undecided'}}],releaseHolds:['home'],catalog:{writers:[{id:'user',name:'Sam'}]},actor:'user'}
}
test('the next action follows current Project Work even with missing historical Discovery and an independent release hold',()=>{
 const s=sample(),home=s.cards[0]
 let view=journey(s,home)
 assert.equal(view.next.milestone,'4')
 assert.deepEqual(view.next.needs,[s.cards[1]])
 assert.deepEqual(view.holds,[home])
 assert.equal(view.item.area,'design')
 assert.match(view.summary,/M1 Complete.*M4 Next/)
 assert.match(view.summary,/Do not republish/)
 s.decisions[4]={};s.decisions[5]={models:{home:'v1'}};s.referenceState={home:'v2'}
 view=journey(s,home)
 assert.equal(view.next.milestone,'5')
 assert.deepEqual(view.next.needs,[home])
 s.brand='changed'
 assert.equal(journey(s).next.milestone,'3')
})
test('project-specific tracks and independent creative, content and campaign steps',()=>{
 const s=sample()
 s.active.tracks=['organic']
 const card={type:'activity',kind:'project_task',title:'New launch',id:'post',version:'1',ready:true,copy:true,requiresDesign:true}
 s.cards=[card]
 const view=journey(s,card)
 assert.equal(view.next.label,'Ongoing marketing')
 assert.equal(view.item.label,'Creative review')
 assert.ok(!view.items.some(x=>x.label.includes('WordPress')))
 card.requiresDesign=false;card.approved=true
 assert.equal(journey(s,card).item.label,'Delivery & results')
 card.stage='verified'
 assert.equal(journey(s,card).next,undefined)
 assert.equal(journey(sample()).next.milestone,'4')
})
test('chat opens review only and can disambiguate a date, person, priority and selected page',()=>{
 const s=sample(),c=s.cards[0]
 for(const q of ['What is the next step that I need to take?', 'Why is the CCTV page blocked?', 'Show designer’s progress','Where are we?'])assert.equal(managerIntent(q).panel,'progress')
 assert.equal(managerIntent('Approve M7').panel,'release')
 assert.equal(managerIntent('Can we add three service pages?').panel,'edit')
 const q='Move the homepage deadline to Friday'
 assert.equal(managerIntent(q).panel,'work')
 assert.equal(requestedCard(s,q),c)
 assert.equal(workSuggestion(s,c,q,new Date(2026,11,17)).due,'2026-12-18')
 assert.equal(workSuggestion(s,c,'Reassign this to me').writer,'user')
 assert.equal(workSuggestion(s,c,'Mark this urgent').priority,'urgent')
 assert.equal(workSuggestion(s,c,'Assign this to unknown').writer,'')
 s.cards.push({...c,id:'two'})
 assert.equal(requestedCard(s,q,c),null)
 assert.equal(proposedCommand('{"request":"Review M6"}').command.panel,'batch')
 for(const msg of ['Do not approve M2','Publish now','Delete this project'])assert.throws(()=>proposedCommand(JSON.stringify({request:msg})))
})

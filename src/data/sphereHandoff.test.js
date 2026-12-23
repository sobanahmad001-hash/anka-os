import test from 'node:test'
import assert from 'node:assert/strict'
import {assignmentBlock} from './sphereProduction.js'
import {visibleQueue,portableBrief} from './teamQueue.js'
const email={type:'activity',channel:'email',dependency:'M1 · Approve the execution plan'}
test('assignment eligibility follows service, decision and ownership',()=>{
 assert.equal(assignmentBlock(email,['email'],true),'')
 assert.match(assignmentBlock(email,['organic'],true),/Email/)
 assert.match(assignmentBlock({...email,channel:'social'},['email'],true),/Social/)
 for(const n of [2,3,4,5])assert.equal(assignmentBlock({...email,dependency:'M'+n+' · Review'},['email'],true),'M'+n+' · Review')
 assert.ok(assignmentBlock(email,['email'],false))
 assert.ok(assignmentBlock({...email,revision:1},['email'],true))
})
test('portable brief keeps both dates, ignores private fields',()=>{
 const text=portableBrief({card:{title:'Offer',channel:'email',calendar_date:'2027-01-06',notes:'secret',brief:'secret'},due:'2027-01-04',sourceId:'a',project:{project_name:'Pilot'}},'v1','Approved facts')
 for(const part of ['Work due: 2027-01-04','Publication target: 2027-01-06','Approved facts','v1','Subject'])assert.ok(text.includes(part))
 assert.doesNotMatch(text,/secret/)
})
test('personal attention is scoped even with an active filter',()=>{
 const r={project:{project_name:'P',lanes:['content']},card:{title:'Item'},blocked:true}
 const rows=[r,{...r,mine:true}]
 assert.equal(visibleQueue(rows,'My Day','','attention').length,1)
 assert.equal(visibleQueue(rows,'Overview','','attention').length,2)
})

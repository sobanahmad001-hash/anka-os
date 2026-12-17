import test from 'node:test'
import assert from 'node:assert/strict'
import {suggestedSplit} from './salesLeadPlan.js'

const pick=(id,state='ready',batch='a')=>({id,state,batch})
const agent=(id,items,remaining=10)=>({id,items,remaining,enabled:true})
const rows=[1,2,3,4,5,6].map(id=>({id,revision:7,state:id===3?'review':'ready'}))
const team=[agent('north',[pick(1),pick(4),pick(3,'review')]),agent('south',[pick(2),pick(5,'ready','b')])]

test('territory matches stay attached to the original lead across mixed batches',()=>{
 const plan=suggestedSplit(team,'a',rows,'ready')
 assert.deepEqual(plan.map(p=>[p.id,p.agent]),[[1,'north'],[4,'north'],[2,'south']])
 assert.ok(plan.every(p=>p.suggested&&p.revision===7))
 assert.deepEqual(suggestedSplit(team,'a',rows,'ready',[2]).map(p=>p.id),[2])
 assert.deepEqual(suggestedSplit(team,'a',rows,'review'),[{id:3,revision:7}])
 assert.deepEqual(suggestedSplit(team,'a',rows,'hold'),[])
})
test('restricted, held, owned, duplicate and archived leads cannot enter a suggestion',()=>{
 const changed=rows.map(r=>({...r}))
 changed[0].restriction='Restricted'
 changed[1].archived=true
 changed[3].owner='taken'
 changed[4].state='hold'
 const all=agent('a',rows.map(r=>pick(r.id)))
 assert.deepEqual(suggestedSplit([all,all],'a',changed,'ready').map(p=>p.id),[6])
})
test('capacity, paused agents and stale batch filters fail closed',()=>{
 const plan=[{...team[0],enabled:false},agent('x',[pick(1)],0),agent('y',[pick(2),pick(4)],1)]
 assert.deepEqual(suggestedSplit(plan,'a',rows,'ready').map(p=>p.id),[2])
 assert.deepEqual(suggestedSplit(plan,'old',rows,'ready'),[])
})

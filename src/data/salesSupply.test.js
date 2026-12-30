import {test} from 'node:test'
import assert from 'node:assert/strict'
import {forecast,reviewQueue,distribution,campaignResults,sharedCapacity} from './salesSupply.js'

const agent={enabled:true,id:'a',city:'Austin',sector:'HVAC',remaining:20,capacity:20,day:'2026-12-30',timezone:'America/Chicago',weekdays:[1,2,3,4,5]}
const contact={id:'r',owner_id:'a',details:{phone:'123'},tasks:[],meetings:[]}
const task={id:'t',category:'promise',due_at:'2026-12-30T15:00Z',assignee:'a'}
const lead={id:'p',state:'ready',campaign:'c',eligible:true}
const camp={id:'c',status:'live',spec:{city:'Austin',sector:'HVAC'}}
test('promises, follow-ups, replies and first contacts use capacity once',()=>{
 const rows=[{...contact,tasks:[task,task],reply:'yes'}, {...contact,id:'s'}, {...contact,id:'t',declined:true}]
 const a=forecast(agent,rows)
 assert.equal(a.today,18)
 assert.equal(a.need,98)
 assert.equal(forecast({...agent,remaining:2},rows).today,2)
 assert.equal(forecast({...agent,enabled:false},rows).need,0)
 assert.equal(forecast({...agent,weekdays:[1,2,4,5]},rows).today,0)
})
test('a ready lead counts once across agents, drafts, holds and duplicate matches excluded',()=>{
 const a={...agent,today:2,need:8}
 const rows=[lead,lead,{...lead,id:'x',state:'hold'},{...lead,id:'y',eligible:false}]
 const result=distribution(camp,[a,{...a,id:'b'}],rows)
 assert.equal(result.short,15)
 assert.equal(result.picks.length,1)
 assert.equal(distribution({...camp,status:'pending'},[a],rows).picks.length,0)
})
test('review before escalation and exclude resolved or scheduled work',()=>{
 const rows=[{...contact,last_contact:'2026-12-20',tasks:[task]}, {...contact,id:'k',last_contact:'2026-12-20'}, {...contact,id:'x',last_contact:'2026-12-20',meetings:[{state:'pending'}]}]
 assert.deepEqual(reviewQueue(rows,[{contact:'r',newer:true,type:'Promise'}]).map(x=>x.reason),['Check newer activity','Check next action'])
})
test('count each deal once and separate held meetings from wins',()=>{
 const rows=[{...contact,meetings:[{id:1,state:'held',deal:'d',business_pipeline:'p'},{id:2,state:'held',deal:'d',business_pipeline:'p'}]}]
 const stats=campaignResults({...camp,pipeline:'p'},[{...lead,contact:'r'}],rows,[{id:'d',qualified:true,state:'won'}])
 assert.deepEqual(stats,{held:2,qualified:1,won:1})
})
test('overlapping campaigns share capacity and respect state boundaries',()=>{
 const campaigns=[camp,{...camp,id:'d'}]
 const agents=campaigns.map(c=>sharedCapacity(c,campaigns,[{...agent,need:11,today:3,state:'TX'}])[0])
 assert.equal(agents[0].need+agents[1].need,11)
 assert.equal(agents[0].today+agents[1].today,3)
 assert.equal(distribution(camp,agents,[{...lead,region:'CA'}]).picks.length,0)
})
test('past meetings never count as wins from a new source',()=>{
 const r={...contact,meetings:[{id:1,state:'held',starts:'2026-12-01',deal:'d',business_pipeline:'p'}]}
 assert.equal(campaignResults({...camp,pipeline:'p'},[{...lead,contact:'r',since:'2026-12-29'}],[r],[{id:'d',state:'won',qualified:true}]).won,0)
})

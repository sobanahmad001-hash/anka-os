import test from 'node:test'
import assert from 'node:assert/strict'
import {ownerSnapshot,reference} from './ownerWorkshop.js'

const now=Date.parse('2026-12-18T00:00Z')
const pages=[1,2,3].map(id=>({id,kind:'page',title:'Page '+id,dependency:'M4 · Review search intent and sitemap',visualWait:'M4 · Review search intent and sitemap',due:'2026-12-15'}))
const plan={project:'a',name:'Fixture',cards:pages}
test('one milestone decision per project, original flags retained and independent work visible',()=>{
 const independent={id:4,kind:'task',title:'Prepare'}
 const s=ownerSnapshot(null,[{...plan,cards:[...pages,independent]},{...plan,project:'b'}],now)
 assert.equal(s.brief.rows.length,2)
 assert.equal(s.decisions.length,6)
 assert.equal(s.brief.independent,1)
 assert.match(s.brief.rows[0].note,/3 affected items/)
 assert.deepEqual(s.brief.rows[0].target,{type:'project',id:'a'})
 assert.equal(ownerSnapshot(null,[{...plan,cards:[independent]}],now).brief.rows.length,0)
})
test('delivery holds survive grouping and copy can progress while design waits',()=>{
 const s=ownerSnapshot(null,[{...plan,cards:[{...pages[0],stage:'hold'},{...pages[1],dependency:null,requiresDesign:true}]}],now)
 assert.equal(s.brief.rows[0].tag,'Hold')
 assert.equal(s.brief.independent,1)
 assert.ok(s.brief.rows.some(r=>r.tag==='M4'))
})
test('the brief checks later activity, prioritizes promises, limits chat and strips private fields',()=>{
 const rows=Array.from({length:5},(_,id)=>({id,name:'Confidential',owner_id:'u',details:{},history:[{outcome:'won',occurred_at:'2026-12-16',summary:'SECRET'}],
 tasks:[{assignee:'u',category:id===3?'promise':'ordinary',due_at:'2026-12-15',title:'SECRET'}],meetings:[]}))
 const s=ownerSnapshot({rows,agents:[{id:'u',label:'Sensitive'}]},[plan],now)
 const view=reference({type:'Decisions'},s)
 assert.equal(view.decisions.length,3)
 assert.equal(view.decisions[0].tag,'Promise')
 assert.match(view.decisions[0].note,/Later activity/)
 assert.doesNotMatch(JSON.stringify(view),/Confidential|SECRET|Sensitive/)
 assert.equal(view.timeZone,'Asia/Karachi')
 assert.equal(s.brief.rows[0].target.id,3)
})
import {reviewIndex,changesSince} from './ownerBrief.js'
test('the reviewed snapshot contains only fingerprints, and disappears from the comparison when newer than the view',async()=>{
 const a=await reviewIndex(ownerSnapshot(null,[plan],now).brief)
 const b=await reviewIndex(ownerSnapshot(null,[],now+1).brief)
 assert.doesNotMatch(JSON.stringify(a),/Fixture|sitemap/)
 assert.equal(changesSince(a,b),null)
 assert.deepEqual(changesSince(b,a),{at:now,added:0,absent:1})
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {ownerHome,ownerSnapshot,reference,ownerPrompt,loadOwner,scopeOf,showTime} from './ownerWorkshop.js'

const membership={role:'system_owner',organizationId:'o',organization:{slug:'anka-sphere'}}
const root='/sphere/workspace'
test('Owner Workshop only replaces Today for the active Sphere owner, with an escape to classic navigation',()=>{
 assert(ownerHome(membership,'o',root,''))
 assert(ownerHome(membership,'o',root+'/',''))
 for(const role of ['operations_admin','member','project_owner','manager'])assert(!ownerHome({...membership,role},'o',root,''))
 assert(!ownerHome(membership,'x',root,''))
 assert(!ownerHome(membership,'o',root,'?classic=1'))
 assert(!ownerHome(membership,'o',root+'/projects/p',''))
 assert(!ownerHome({...membership,organization:{slug:'other'}},'o',root,''))
})
const time=Date.parse('2026-12-17T10:00:00Z')
const plan={name:'Demo',project:'p',org:'o',writers:[{id:'u',name:'Writer'}],cards:[
 {kind:'page',id:'a',title:'Home',stage:'hold',delivery:{hold:true},writer:'u',due:'2026-12-15'},
 {kind:'page',id:'b',title:'About',approved:true,stage:'verified'},
 {kind:'page',id:'c',title:'Services',ready:true,version:'v',copy:false}]}
const contact={id:'x',name:'Test',details:{email:'hidden',phone:'hidden',company_name:'Company'},owner_id:'u',tasks:[],meetings:[{state:'pending',starts:'2026-12-17T15:00:00Z',zone:'America/Chicago',answer:'Brief'}]}
const board={rows:[contact],deals:[{id:'y',name:'Won',state:'won'},{id:'z',name:'Closed',state:'won',accepted:true}],agents:[{id:'u',label:'Example'}]}
test('combined decisions prioritize holds, avoid double-counting overdue items and retain correct record targets',()=>{
 const s=ownerSnapshot(board,[plan],time)
 assert.deepEqual(s.decisions.map(x=>x.tag),['Hold','Needs closer','Won','Review'])
 assert.equal(s.events.length,2)
 assert.equal(s.events[0].target.card,'a')
 assert.equal(s.events[1].target.id,'x')
 assert.equal(s.people[0].late,1)
 assert.equal(s.people[1].open,1)
 assert.equal(scopeOf(s.decisions[2].target),'Sales')
 assert.match(showTime(contact.meetings[0].starts,contact.meetings[0].zone),/9:00/)
 assert.match(showTime(contact.meetings[0].starts,'bad-zone'),/Check/)
})
test('record summaries exclude unrelated records, contact details and credentials',()=>{
 const s=ownerSnapshot(board,[plan],time)
 const msg=ownerPrompt('Summarize',reference({type:'contact',id:'x'},s))
 assert.match(msg,/Brief/)
 assert.doesNotMatch(msg,/hidden|Demo|Closed/)
 const work=reference({type:'work',id:'p',kind:'page',card:'c'},s,{copy:'Current wording',design:{file_path:'hidden'}})
 assert.equal(work.copy,'Current wording')
 assert.doesNotMatch(JSON.stringify(work),/hidden|Company/)
 assert.equal(reference({type:'work',id:'p',kind:'page',card:'missing'},s),null)
 assert(ownerPrompt('a'.repeat(2700),{answer:'x'.repeat(9000)}).length<=8000)
})
test('null deals and no meeting dates do not fabricate estimates or crash the briefing',()=>{
 const s=ownerSnapshot({rows:[],deals:null,activity_totals:null},[plan],time)
 assert.equal(s.summary.total.won,0)
 assert.equal(s.events.length,1)
 assert.equal(ownerSnapshot(null,[]).summary,null)
})
test('requests are scoped, tolerate partial failure and reject responses for another organization',async()=>{
 const requests=[]
 const query=data=>({select(){return this},eq(k,v){assert.equal(k,'organization_id');assert.equal(v,'o');return this},is(){return this},order(){return this},limit(){return this},async abortSignal(){return {data}}})
 const client={from:()=>query([{id:'p',name:'A'}]),rpc(name,args){requests.push([name,args]);return query(name==='sales_role'?'none':{...plan,org:'different'})}}
 const raw=await loadOwner(client,'o',new AbortController().signal)
 assert.equal(raw.board,null);assert.equal(raw.plans.length,0);assert.equal(raw.issues.length,2)
 assert.deepEqual(requests.map(r=>r[0]),['sales_role','sphere_production'])
 await assert.rejects(loadOwner(client,'o',AbortSignal.abort()))
})

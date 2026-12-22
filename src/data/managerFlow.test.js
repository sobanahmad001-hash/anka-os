import test from 'node:test'
import assert from 'node:assert/strict'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {readFileSync} from 'node:fs'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as flow from './managerFlow.js'
import * as setup from './managerSetup.js'
import * as production from './sphereProduction.js'

function setupState(){
 const answers={name:'Fixture',goal:'Portfolio',audience:'Business',offers:'Services',limits:'No unconfirmed claims'}
 const plan={timezone:'UTC',objectives:'Build portfolio',services:['website'],items:[{service:'website',type:'page',slug:'/',title:'Homepage',due:'2027-01-05',needs_design:true}]}
 const draft={answers,summary:'Design a portfolio for the agency.',status:Object.fromEntries(Object.keys(answers).map(k=>[k,'Proposed'])),approver:'Manager',tracks:[],models:[],start:'2026-12-17',execution:{plan,references:[0],goal:answers.goal,version:2}}
 return {project:'p',name:'Agency',revision:2,stamp:'current',draft,active:{},decisions:{},cards:[],services:[],earlyOptions:[],events:[],history:[],designers:[],
  catalog:{plans:[],writers:[],reviewers:[],pages:[],services:[{id:'website',available:true}],type:'internal'}}
}
test('only a local review intent is produced for setup, decisions, early research and handoffs',()=>{
 assert.equal(flow.managerIntent('Set project goal to Establish the brand').goal,'Establish the brand')
 assert.equal(flow.managerIntent("What's blocking us?").panel,'progress')
 assert.equal(flow.managerIntent('Approve M2: choose direction B').note,'choose direction B')
 assert.equal(flow.managerIntent('Start SEO research alongside branding').panel,'policy')
 assert.equal(flow.managerIntent('Reassign this task to me').panel,'work')
 assert.equal(flow.managerIntent('Do not approve M1'),null)
 assert.equal(flow.managerIntent('Publish now'),null)
 assert.equal(flow.managerIntent('Generate the next ten website pages').panel,'edit')
})
test('AI suggestions stay editable, deduplicate work, and cannot carry authority, IDs or actions',()=>{
 const s=setupState(), plan=flow.starterPlan(s)
 const json=JSON.stringify({items:[
  {service:'website',title:'Different title',slug:'/',brief:'Duplicate'},
  {service:'website',title:'Case study',slug:'/case',brief:'Confirm evidence',days:4,assignee:'untrusted',review_owner:'unknown',approved:true,action:'publish'},
  {service:'website',title:'Again',slug:'/CASE/',brief:'Duplicate'},
  {service:'creative',title:'Unavailable',brief:'No service'}]})
 const value=flow.fromAnswer(json,s,plan,'2026-12-17')
 assert.equal(plan.items.length,1)
 assert.equal(value.items.length,2)
 assert.deepEqual(value.items[1],{type:'page',service:'website',title:'Case study',slug:'/case',brief:'Confirm evidence',due:'2026-12-21',needs_design:true,priority:'normal'})
 assert.ok(flow.readyPlan(value,s.catalog,[]))
 assert.equal(!!flow.readyPlan(value,s.catalog,[0]),false)
 assert.throws(()=>flow.fromAnswer('nonsense',s,plan,'2026-12-17'))
})
test('missing inputs, changed identity, reference state and release remain distinct',()=>{
 const s=setupState()
 assert.equal(flow.pipeline(s).next,'review')
 s.draft.status.goal='Unknown'
 assert.equal(flow.pipeline(s).next,'goal')
 s.draft.status.goal='Confirmed'
 s.active={tracks:['website'],models:['home']}
 s.brand='current'
 s.decisions={1:{},2:{},3:{brand:'old'},4:{},5:{models:{home:'v1'}}}
 assert.equal(flow.pipeline(s).label,'Review visual identity')
 s.decisions[3].brand='current'
 s.referenceState={home:'v2'}
 assert.match(flow.pipeline(s).label,/reference design/i)
 s.referenceState.home='v1'
 assert.equal(flow.pipeline(s).next,'batch')
 s.cards=[{kind:'page',id:'home',delivery:{package:'new',source:'ref'}}]
 s.decisions[6]={home:{package:'new',source:'ref'}}
 assert.equal(flow.pipeline(s).next,'release')
 s.cards[0].delivery.package='updated'
 assert.equal(flow.pipeline(s).next,'batch')
})

test('manager chat reviews the exact version, cancels, detects conflicts and confirms one atomic start',async t=>{
 const env=mountedEnvironment()
 const saved={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
 let allow=false,focus,live=setupState()
 const writes=[]
 Object.assign(env.window,{setInterval:()=>1,clearInterval(){},confirm:()=>allow,addEventListener(name,fn){if(name==='focus')focus=fn},removeEventListener(){}})
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
 const supabase={async rpc(name,{p_project,p_action,p_input}){
  assert.equal(name,'sphere_manager_flow');assert.equal(p_project,'p')
  if(p_action==='read')return {data:structuredClone(live)}
  writes.push(p_action)
  assert.equal(p_input.revision,live.revision);assert.equal(p_input.stamp,live.stamp)
  assert.equal(p_input.plan,undefined)
  live.active={tracks:['website'],models:['home']};live.decisions[1]={};live.revision++
  return {data:{items:[{}]}}
 }}
 const noop=()=>null
 const modules={react:React,'../data/managerFlow.js':flow,'../data/managerSetup.js':setup,'../data/sphereProduction.js':production,
  './ServicePlanner.jsx':{PlanPreview:({plan})=>plan.items[0].title},'./SphereProduction.jsx':{Decisions:noop},'../lib/supabase':{supabase}}
 const code=transformSync(readFileSync(new URL('../components/ManagerFlow.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
 const mod={exports:{}}
 new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
 const root=createRoot(env.container)
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,saved)})
 const button=label=>elements(env.container,'button').find(b=>b.textContent.includes(label))
 const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
 const click=label=>act(async()=>props(button(label)).onClick())
 await act(async()=>root.render(createElement(mod.exports.default,{id:'p',command:flow.managerIntent('Approve M1')})))
 assert.match(env.container.textContent,/Homepage/)
 await click('Approve M1')
 assert.deepEqual(writes,[])
 live.revision=3;live.draft.execution.version=3
 await act(async()=>focus())
 assert.ok(props(button('Approve M1')).disabled)
 await click('Refresh')
 await click('Review 1')
 allow=true
 await click('Approve M1')
 assert.deepEqual(writes,['start'])
 assert.match(env.container.textContent,/M1 approved/)
})

test('even with no delivery record, stale reference approval and WordPress holds stay visible while copy can progress',()=>{
 const s=setupState()
 s.active={tracks:['website'],models:['home','other']}
 s.decisions={1:{},2:{},3:{brand:'brand'},4:{},5:{models:{home:'old',other:'same'}}}
 s.brand='brand'
 s.releaseHolds=['home']
 s.referenceState={other:'same'}
 s.cards=[{kind:'page',id:'home',title:'Homepage',copy:true,delivery:null},
  {kind:'page',id:'other',title:'Reference',approved:true},
  {kind:'page',id:'current',title:'Local service',ready:false,visualWait:'M5 · Review designs'}]
 const result=flow.managerGuidance(s,'page','current')
 assert.deepEqual(result.missing.map(c=>c.title),['Homepage'])
 assert.deepEqual(result.holds,['Homepage'])
 const held=structuredClone(s)
 held.brand='changed'
 held.cards[2].dependency='M3 · Review current visual identity'
 assert.match(flow.managerGuidance(held,'page','current').action,/Waiting for M3/)
 assert.doesNotMatch(flow.managerGuidance(held,'page','current').action,/submit the copy/)
 assert.match(result.action,/submit the copy for approval/)
 assert.match(result.action,/Design is waiting for M5/)
 assert.equal(flow.managerGuidance(s,'page','foreign').action,'')
 assert.equal(flow.pipeline(s).blocked.length,2)
 s.referenceState.home='new'
 assert.equal(flow.managerGuidance(s,'page','current').missing.length,1)
 s.decisions[5].models.home='new'
 assert.equal(flow.managerGuidance(s,'page','current').missing.length,0)
})

test('routing counts a task and its matching handoff once and surfaces their common blocker',()=>{
 const items=Array.from({length:11},(_,i)=>({id:String(i),kind:i<8?'engagement_work_item':'page',late:i<8,pending:i>=7,blocker:'Review identity'}))
 const s=flow.routingSummary([...items,items[7]])
 assert.deepEqual([s.items.length,s.late,s.pending,s.missing],[11,8,4,0])
 assert.deepEqual(s.holds,[['Review identity',11]])
 const update=flow.routingSummary([{id:'q',kind:'page',next:'First'},{id:'q',kind:'page',next:'Second'},{id:'q',kind:'project_task'}])
 assert.equal(update.items.length,2)
 assert.equal(update.missing,1)
 assert.ok(update.items.every(x=>x.next!=='First'))
 assert.deepEqual(flow.routingSummary([]).items,[])
})

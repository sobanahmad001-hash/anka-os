import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import * as proposals from './editorProposal.js'
import * as workTools from '../hooks/workTools.js'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

function editorDependencies(user={id:'fixture'},supabase){
  const auth={useAuth:()=>({user})}
  const code=transformSync(readFileSync(new URL('../hooks/useWorkingDraft.js',import.meta.url),'utf8'),{format:'cjs'}).code
  const mod={exports:{}}
  new Function('require','module','exports',code)(id=>id==='react'?React:id==='../lib/supabase'?{supabase}:auth,mod,mod.exports)
  return {
    '../data/editorProposal.js':proposals,
    '../hooks/workTools.js':workTools,
    '../hooks/useWorkingDraft.js':mod.exports,
    './CreativePreview.jsx':({design})=>'Preview '+design.id,
    './WorkChecks.jsx':()=>null,
  }
}

test('combined contributor opens marketing entry, saves copy and reopens the same record',async t=>{
  const env=mountedEnvironment()
  const previous={requestAnimationFrame:globalThis.requestAnimationFrame,document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{requestAnimationFrame:fn=>fn(),document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  let copy='Initial copy',version=null
  const supabase={async rpc(name,args){
    if(name==='my_project_work_roles')return {data:[{project_id:'p',project_name:'Fixture',lanes:['content','marketing']}]}
    assert.equal(name,'project_role_work')
    assert.equal(args.p_project,'p')
    if(args.p_action==='engagements')return {data:[]}
    if(args.p_action==='list')return {data:[{kind:'project_task',id:'post',title:'January post',status:'Open'}]}
    assert.equal(args.p_source,'post')
    if(args.p_action==='save'){copy=args.p_input.copy;version=args.p_request;return {data:version}}
    assert.equal(args.p_action,'read')
    return {data:{title:'January post',editable:true,copy,version,detail:{needs_design:false}}}
  }}
  const modules={...editorDependencies(),react:React,'../lib/supabase':{supabase},'../context/AuthContext':{useAuth:()=>({user:{id:'fixture'}})},'../apps/ProjectDesignQueues':()=>null}
  const code=transformSync(readFileSync(new URL('../components/ProjectRoleWork.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const click=text=>act(async()=>props(elements(env.container,'button').find(b=>b.textContent===text)).onClick())
  const choose=()=>act(async()=>props(elements(env.container,'select').at(-1)).onChange({target:{value:'project_task/post'}}))
  await act(async()=>root.render(createElement(mod.exports.default)))
  assert.doesNotMatch(env.container.textContent,/Approve saved handoff|Project team and work roles/)
  await click('Marketing')
  assert.match(env.container.textContent,/Add calendar entry/)
  await choose()
  await act(async()=>props(elements(env.container,'textarea')[0]).onChange({target:{value:'Reviewed post copy'}}))
  await click('Save draft')
  assert.ok(version)
  assert.equal(props(elements(env.container,'textarea')[0]).value,'Reviewed post copy')
  await click('Content')
  await choose()
  assert.equal(props(elements(env.container,'textarea')[0]).value,'Reviewed post copy')
})

test('ordinary owner reopens a local edit and saves it on the original page with project permissions',async t=>{
  const env=mountedEnvironment()
  const keys=['window','document','sessionStorage','IS_REACT_ACT_ENVIRONMENT']
  const previous=Object.fromEntries(keys.map(key=>[key,globalThis[key]]))
  const store=new Map()
  const sessionStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)}
  Object.assign(globalThis,{window:env.window,document:env.document,sessionStorage,IS_REACT_ACT_ENVIRONMENT:true})
  const user={id:'00000000-0000-4000-8000-000000000001',app_metadata:{provider:'email'}}
  const project='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003'
  const record={title:'About',copy:'Original',version:null,manager:true,editable:true}
  const calls=[]
  const supabase={async rpc(name,args){
    calls.push([name,args.p_action])
    if(name!=='project_role_work')return {error:{code:'42501',message:'Private drafts require a restricted team session'}}
    assert.deepEqual([args.p_project,args.p_kind,args.p_source],[project,'page',id])
    if(args.p_action==='read')return {data:{...record}}
    assert.equal(args.p_action,'save')
    assert.equal(args.p_previous,record.version)
    record.copy=args.p_input.copy;record.version=args.p_request
    return {data:record.version}
  }}
  const modules={...editorDependencies(user,supabase),react:React,'../lib/supabase':{supabase},
    '../context/AuthContext':{useAuth:()=>({user})},'../apps/ProjectDesignQueues':()=>null}
  const code=transformSync(readFileSync(new URL('../components/ProjectRoleWork.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(key=>modules[key],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]
  const toggle=open=>act(async()=>props(elements(env.container,'details')[0]).onToggle({currentTarget:{open}}))
  const field=()=>props(elements(env.container,'textarea')[0])
  await act(async()=>root.render(createElement(mod.exports.SourceRoleBrief,{project,kind:'page',id})))
  await toggle(true)
  assert.equal(field().value,'Original')
  assert.ok(!field().disabled&&!field().readOnly)
  await act(async()=>field().onChange({target:{value:'Owner-reviewed wording'}}))
  await toggle(false)
  await toggle(true)
  assert.equal(field().value,'Owner-reviewed wording')
  assert.equal(record.copy,'Original')
  const save=elements(env.container,'button').find(button=>button.textContent==='Save draft')
  await act(async()=>props(save).onClick())
  assert.ok(record.version)
  assert.equal(record.copy,'Owner-reviewed wording')
  store.clear()
  await toggle(false)
  await toggle(true)
  assert.equal(field().value,record.copy)
  assert.deepEqual([...new Set(calls.map(([name])=>name))],['project_role_work'])
})

test('manager sends the displayed design and copy IDs, preserves retries and reloads revision requests',async t=>{
  const env=mountedEnvironment()
  const previous={requestAnimationFrame:globalThis.requestAnimationFrame,document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{requestAnimationFrame:fn=>fn(),document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const record={title:'Homepage',number:3,copy:'Headline',detail:{needs_design:true},manager:true,
    version:'copy3',editable:true,ready:true,designer:'artist',copy_approved:'copy3',receipt:'exact-page-receipt',
    design:{id:'design1',copy:'copy3',status:'ready_for_internal_review',number:1}}
  const requests=[]
  const supabase={async rpc(name,args){
    assert.equal(name,'project_role_work')
    if(args.p_action==='read')return {data:structuredClone(record)}
    requests.push(args)
    if(requests.length===1)return {error:{message:'Response lost'}}
    if(args.p_action==='changes_design'){
      record.change_reason=args.p_input.reason
      record.change_target='design'
      record.design.status='changes_required'
    }else if(args.p_action==='review')record.approved=record.version
    return {data:{}}
  }}
  const modules={...editorDependencies(),react:React,'../lib/supabase':{supabase},'../context/AuthContext':{},'../apps/ProjectDesignQueues':()=>null}
  const code=transformSync(readFileSync(new URL('../components/ProjectRoleWork.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const btn=name=>elements(env.container,'button').find(b=>b.textContent===name)
  const click=name=>act(async()=>props(btn(name)).onClick())
  const open=key=>act(async()=>root.render(createElement(mod.exports.Brief,{project:'p',kind:'page',id:'home',key})))
  await open(1)
  assert.match(env.container.textContent,/exact-page-receipt/)
  assert.doesNotMatch(env.container.textContent,/Open page design/)
  assert.match(env.container.textContent,/Preview design1/)
  await click('Request changes')
  assert.ok(props(btn('Request design changes')).disabled)
  await act(async()=>props(elements(env.container,'textarea').at(-1)).onChange({target:{value:'Revise mobile'}}))
  await click('Request design changes')
  assert.match(env.container.textContent,/Response lost/)
  await click('Request design changes')
  assert.deepEqual(requests[0],requests[1])
  assert.equal(requests[1].p_previous,'copy3')
  assert.deepEqual(requests[1].p_input,{design_version:'design1',reason:'Revise mobile'})
  assert.match(env.container.textContent,/Revise mobile/)
  assert.ok(!btn('Approve copy and design'))
  Object.assign(record,{change_reason:null,change_target:null,design:{...record.design,status:'ready_for_internal_review',number:2,id:'design2'}})
  await open(2)
  assert.match(env.container.textContent,/Preview design2/)
  await click('Approve copy and design')
  assert.equal(requests.at(-1).p_previous,'copy3')
  assert.deepEqual(requests.at(-1).p_input,{design_version:'design2'})
  assert.ok(!btn('Approve copy and design'))
})

test('calendar assignment refreshes the design panel without closing the team brief',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  let assigned=false,reads=0,updates=0
  const supabase={rpc(name,args){
    assert.equal(name,'source_design_assignment')
    assert.deepEqual(args,{p_project:'p',p_kind:'engagement_work_item',p_source:'a'})
    reads++
    return {abortSignal:async()=>({data:{can_assign:true,designers:[],...(assigned?{task:'d',assignee_name:'Artist'}:{})}})}
  }}
  const modules={react:React,'../lib/supabase':{supabase},'./ProjectRoleWork.jsx':{
    SourceRoleBrief({onSaved}){
      const [start]=React.useState(()=>reads)
      return createElement('button',{onClick(){assigned=true;onSaved()}},'Route brief '+start)
    }
  }}
  const code=transformSync(readFileSync(new URL('../components/DesignSourceAssignment.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(key=>modules[key],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  await act(async()=>root.render(createElement(mod.exports.default,{projectId:'p',kind:'engagement_work_item',sourceId:'a',teamCalendar:true,onBriefSaved:()=>updates++})))
  const buttons=()=>elements(env.container,'button')
  const route=buttons().find(b=>b.textContent==='Route brief 0')
  assert.ok(route)
  assert.equal(buttons().length,1)
  await act(async()=>route[Object.keys(route).find(key=>key.startsWith('__reactProps$'))].onClick())
  assert.equal(reads,2)
  assert.equal(updates,1)
  assert.ok(buttons().includes(route))
  assert.match(env.container.textContent,/Assigned design.*Artist.*Awaiting first draft/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import * as proposals from './editorProposal.js'
import * as workTools from '../hooks/workTools.js'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

function editorDependencies(){
  const auth={useAuth:()=>({user:{id:'fixture'}})}
  const code=transformSync(readFileSync(new URL('../hooks/useWorkingDraft.js',import.meta.url),'utf8'),{format:'cjs'}).code
  const mod={exports:{}}
  new Function('require','module','exports',code)(id=>id==='react'?React:auth,mod,mod.exports)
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

import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

test('combined contributor opens marketing entry, saves copy and reopens the same record',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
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
  const modules={react:React,'../lib/supabase':{supabase},'../context/AuthContext':{useAuth:()=>({user:{id:'fixture'}})},'../apps/ProjectDesignQueues':()=>null}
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

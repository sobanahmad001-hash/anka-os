import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as authority from './authorityAdministration.js'

async function fixture(t,rpc) {
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  env.window.confirm=()=>true
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const modules={react:React,'./PortfolioTools.jsx':{OwnerTools:()=>null},'./PublishingAccess.jsx':()=>null,'../lib/supabase':{supabase:{rpc}},'../data/authorityAdministration':authority}
  const code=transformSync(readFileSync(new URL('../components/MarketingManagerProjects.jsx',import.meta.url),'utf8'),
    {loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const first=tag=>props(elements(env.container,tag)[0])
  const click=text=>act(async()=>props(elements(env.container,'button').find(b=>b.textContent===text)).onClick())
  const display=(name,args)=>act(async()=>root.render(createElement(mod.exports[name],args)))
  return {first,click,display,container:env.container}
}

test('owner adds and removes only the displayed project binding through the governed authority command',async t=>{
  const commands=[]
  const projects=[{id:'other-binding',project_id:'other'}]
  const envelope={schema_version:1,compatibility_only:true,organization_id:'org',actor_id:'owner',user_id:'manager'}
  const {first,click,display}=await fixture(t,async(name,args)=>{
    if(name==='marketing_manager_access')return {data:[{id:'manager',email:'manager@example.test',projects:[...projects]}]}
    if(name==='get_authority_administration')return {data:{...envelope,token:'current',members:[],projects:[],departments:[],
      snapshot:{...envelope,department_memberships:[],contributor_designations:[],
        project_manager_bindings:projects.map(b=>({...envelope,...b,status:'active'}))}}}
    assert.equal(name,'change_authority_compatibility')
    commands.push(args)
    if(args.p_action==='add_project_manager')projects.push({id:'binding',project_id:args.p_value})
    else projects.splice(projects.findIndex(b=>b.id===args.p_value),1)
    return {data:{...envelope,request_id:args.p_request_id}}
  })
  await display('MarketingManagerAccess',{organizationId:'org',project:{id:'home',name:'Homepage',organization_id:'org'}})
  await act(async()=>first('details').onToggle({currentTarget:{open:true}}))
  await click('Assign to this project')
  await click('Remove from this project')
  assert.deepEqual(commands.map(c=>[c.p_action,c.p_value,c.p_expected_token,c.p_user_id]),[
    ['add_project_manager','home','current','manager'],['revoke_project_manager','binding','current','manager']])
  assert.deepEqual(projects,[{id:'other-binding',project_id:'other'}])
})

test('manager can create a first project, retry a lost response and activate it',async t=>{
  const calls=[],changed=[]
  let projects=[]
  const {display,first,click,container}=await fixture(t,async(name,args)=>{
    assert.equal(name,'marketing_manager_projects')
    if(!args.p_action)return {data:{projects,clients:[]}}
    calls.push(args)
    if(calls.length===1)return {error:{message:'Lost response'}}
    projects=[{id:'home',name:'Homepage',status:args.p_action==='create'?'planning':'active'}]
    return {data:{project_id:'home'}}
  })
  await display('MarketingManagerProjects',{onCreated:id=>changed.push(id)})
  await act(async()=>first('input').onChange({target:{value:'Homepage'}}))
  const submit=()=>act(async()=>first('form').onSubmit({preventDefault(){}}))
  await submit()
  assert.match(container.textContent,/Lost response/)
  await submit()
  assert.deepEqual(calls[0],calls[1])
  assert.deepEqual(calls[0].p_input,{name:'Homepage',type:'internal'})
  await click('Activate project')
  assert.equal(calls[2].p_project,'home')
  assert.equal(calls[2].p_action,'activate')
  assert.deepEqual(changed,['home','home'])
})

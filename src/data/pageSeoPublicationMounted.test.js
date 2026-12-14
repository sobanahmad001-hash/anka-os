import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

test('page editor saves and reopens HomeSentra copy and offers site setup when no WordPress target exists',async()=>{
  const env=mountedEnvironment()
  const keys=['window','document','IS_REACT_ACT_ENVIRONMENT']
  const prior=Object.fromEntries(keys.map(k=>[k,globalThis[k]]))
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const project={id:'90d76f02-69a6-47e2-b77e-7bac5adf6f2c',organization_id:'test-org'}
  const page={id:'test-page',path:'/cctv-installation-birmingham/',url:'https://homesentra.com/cctv-installation-birmingham/'}
  const record={page:page.id,url:page.url,canEdit:true,targets:[],draft:null}
  const calls=[]
  const client={rpc:async(name,params)=>{
    calls.push(name)
    assert.equal(params.p_page,page.id);assert.equal(params.p_project,project.id)
    if(name==='save_website_page_seo_change'){
      assert.equal(params.p_previous,null);assert.equal(params.p_url,page.url)
      record.draft={id:params.p_id,version:1,fields:params.p_fields,url:page.url}
    }else assert.equal(name,'website_page_seo_changes')
    return {data:structuredClone(record)}
  }}
  const code=transformSync(readFileSync(new URL('../components/PageSeoPublication.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const module={exports:{}}
  new Function('require','module','exports','React',code)(mod=>mod==='react'?React:{supabase:client},module,module.exports,React)
  const props=node=>node[Object.keys(node).find(k=>k.startsWith('__reactProps$'))]
  const editor=React.createElement(module.exports.default,{project,page,client})
  const root=createRoot(env.container)
  try{
    await act(async()=>root.render(editor))
    const title=()=>elements(env.container,'input')[0]
    await act(async()=>props(title()).onChange({target:{value:'CCTV installation in Birmingham'}}))
    await act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))
    assert.match(env.container.textContent,/version 1 saved in Anka/i)
    await act(async()=>root.render(null))
    await act(async()=>root.render(editor))
    assert.equal(props(title()).value,'CCTV installation in Birmingham')
    assert.equal(record.draft.fields.schema,null)
    assert.match(env.container.textContent,/Check WordPress publication connection/)
    assert.doesNotMatch(env.container.textContent,/Verified on the live page|Approve and publish/)
    assert.deepEqual(calls,['website_page_seo_changes','save_website_page_seo_change','website_page_seo_changes'])
  }finally{await act(async()=>root.unmount());Object.assign(globalThis,prior)}
})

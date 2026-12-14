import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

test('page owner sees exact destination and grants private-draft consent before creating the binding',async()=>{
  const env=mountedEnvironment(),keys=['window','document','IS_REACT_ACT_ENVIRONMENT']
  const prior=Object.fromEntries(keys.map(k=>[k,globalThis[k]]))
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const project={organization_id:'org',id:'home-sentra'},origin='https://homesentra.com',path='/cctv-installation-birmingham/'
  const page={id:'cctv',url:origin+path},calls=[]
  const offer={page_id:page.id,url:page.url,path,sites:[]}
  const binding={draft_id:'new',origin,path,post_id:42}
  const client={rpc:async()=>({data:structuredClone(offer)}),functions:{invoke:async(name,{body})=>{calls.push({name,body});return {data:binding}}}}
  const code=transformSync(readFileSync(new URL('../components/WebsitePrivateDraftSetup.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}};new Function('require','module','exports','React',code)(k=>k==='react'?React:{supabase:client},mod,mod.exports,React)
  const root=createRoot(env.container),received=[]
  const render=()=>root.render(React.createElement(mod.exports.default,{project,page,version:'design-version',client,onBound:d=>received.push(d)}))
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  try{
    await act(async()=>render());assert.match(env.container.textContent,/Open project connections/)
    await act(async()=>root.render(null));offer.sites.push({id:'live',origin})
    await act(async()=>render())
    assert.match(env.container.textContent,/homesentra.com/);assert.ok(env.container.textContent.includes(path))
    const button=()=>elements(env.container,'button')[0]
    assert.equal(props(button()).disabled,true);assert.equal(calls.length,0)
    await act(async()=>props(elements(env.container,'input')[0]).onChange({target:{checked:true}}))
    await act(async()=>props(button()).onClick())
    assert.deepEqual(calls,[{name:'website-private-draft',body:{action:'bootstrap',confirmed:true,org:'org',project:project.id,page:'cctv',version:'design-version',target:'live',origin,path}}])
    assert.deepEqual(received,[binding])
  }finally{await act(async()=>root.unmount());Object.assign(globalThis,prior)}
})

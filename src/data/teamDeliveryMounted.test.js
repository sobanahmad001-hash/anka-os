import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as delivery from './marketingDestinationDelivery.js'
import * as media from './projectDesignerMedia.js'
import {verifiedFrameBytes} from './creativeAssembly.js'

function mount(t,file,supabase,dependencies={}) {
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const modules={react:React,'../lib/supabase.js':{supabase},'../data/marketingDestinationDelivery.js':delivery,...dependencies}
  const source=readFileSync(new URL('../components/'+file+'.jsx',import.meta.url),'utf8')
  const code=transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const click=label=>act(async()=>props(elements(env.container,'button').find(b=>b.textContent.startsWith(label))).onClick())
  return {env,click,render:input=>act(async()=>root.render(createElement(mod.exports.default,input)))}
}

test('only the selected Workshop bytes enter the assignment, never private generation details',async t=>{
  const bytes=new Uint8Array([137,80,78,71,13,10,26,10,0,0])
  const checksum=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')
  const output={id:'one',mime_type:'image/png',byte_length:bytes.length,checksum}
  const incoming=[]
  const supabase={functions:{invoke:async(name,{body})=>{
    assert.equal(name,'project-design-media')
    assert.equal(body.project_id,'project')
    incoming.push(body.action)
    if(body.action==='list')return {data:{enabled:true,jobs:[{status:'ready',kind:'image',id:'job',prompt:'private',outputs:[output]}]}}
    assert.equal(body.job_id,'job')
    return {data:{outputs:[{...output,signed_url:'https://storage.example.test/file'}]}}
  }}}
  const {click,render}=mount(t,'WorkshopFilePicker',supabase,{
    '../data/projectDesignerMedia.js':media,
    '../data/creativeAssembly.js':{verifiedFrameBytes:(source,_,signal)=>verifiedFrameBytes(source,async()=>new Response(bytes),signal)},
  })
  let chosen
  await render({projectId:'project',onSelect:f=>{chosen=f}})
  await click('Choose from Workshop')
  await click('image')
  assert.deepEqual(incoming,['list','original'])
  assert.deepEqual(new Uint8Array(await chosen.arrayBuffer()),bytes)
  assert.equal(chosen.name,'Workshop-'+checksum.slice(0,10)+'.png')
  assert.equal(chosen.type,'image/png')
})

test('schedule requires a granted manager, matching package and a separate user confirmation',async t=>{
  const scheduled=[]
  const state={org:'org',channel:'social',manager:false,zone:'UTC',page_id:'123',day:'2027-01-01',can_publish:true,
    package:{copy:'a',copy_number:1,design:'b',design_number:2,caption:'Agreed caption'},
    delivery:{id:'destination',state:'planned',copy:'a',design:'stale',page_id:'123',timezone:'UTC',due_at:'2027-01-01T11:00:00Z',revision:1},
  }
  const supabase={rpc:(name,args)=>{
    assert.equal(name,'team_marketing_delivery')
    assert.equal(args.p_card,'card')
    return {abortSignal:async()=>({data:structuredClone(state)})}
  },functions:{invoke:async(name,{body})=>{
    assert.equal(name,'marketing-delivery')
    scheduled.push(body)
    state.delivery.state='scheduled'
    return {data:{state:'scheduled'}}
  }}}
  const {env,click,render}=mount(t,'TeamMarketingDelivery',supabase)
  await render({projectId:'project',kind:'project_task',sourceId:'card'})
  assert.doesNotMatch(env.container.textContent,/Approve delivery plan|Schedule on Facebook/)
  state.delivery.design='b'
  await click('Refresh delivery')
  assert.doesNotMatch(env.container.textContent,/Schedule on Facebook/)
  state.delivery.delegated=true
  await click('Refresh delivery')
  assert.doesNotMatch(env.container.textContent,/Schedule on Facebook/)
  state.manager=true
  state.delivery.delegated=false
  await click('Refresh delivery')
  assert.doesNotMatch(env.container.textContent,/Schedule on Facebook/)
  state.publisher=true
  await click('Refresh delivery')
  env.window.confirm=()=>false
  await click('Schedule on Facebook')
  assert.equal(scheduled.length,0)
  env.window.confirm=()=>true
  await click('Schedule on Facebook')
  assert.deepEqual(scheduled,[{team:true,org:'org',project:'project',kind:'project_task',card:'card',id:'destination',revision:1,action:'schedule'}])
  assert.match(env.container.textContent,/Scheduled on Facebook/)
  assert.doesNotMatch(env.container.textContent,/View published result/)
})

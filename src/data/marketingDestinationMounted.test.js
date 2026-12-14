import assert from 'node:assert/strict'
import test from 'node:test'
import React, {act, createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import * as routes from './marketingDestinationDelivery.js'
import * as creativeLinks from './creativeWorkLinks.js'
import {mountedEnvironment, elements} from './testSupport/designVideoDom.js'

test('opening the exact activity shows its destinations, saves manual proof and reopens the same link', async t => {
  const env = mountedEnvironment()
  const globals = ['document','window','Event','Node','HTMLElement','IS_REACT_ACT_ENVIRONMENT']
  const prior = Object.fromEntries(globals.map(key => [key, globalThis[key]]))
  Object.assign(globalThis, {document:env.document, window:env.window, Event:env.window.Event,
    Node:env.window.Node, HTMLElement:env.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT:true})
  const scope = {organizationId:'org',projectId:'project',recordKind:'project_task',recordId:'card'}
  let delivery = {id:'post',project_id:'project',record_id:'card',revision:1,mode:'manual',state:'planned',
    destination:'HomeSentra on Instagram',due_at:'2026-12-18T12:00:00Z',timezone:'UTC'}
  const url = 'https://www.instagram.com/p/fixture/'
  let writes=0, reads=0
  const fixture = {async rpc(name,input) {
    assert.equal(input.p_org,scope.organizationId)
    assert.equal(input.p_project,scope.projectId)
    assert.equal(input.p_kind,scope.recordKind)
    assert.equal(input.p_card,scope.recordId)
    if(name==='marketing_destination_state'){
      reads++
      return {data:{project_id:'project',record_id:'card',can_write:true,can_connect:false,can_publish:false,date:'2026-12-18',creatives:[],deliveries:[{...delivery}]}}
    }
    assert.equal(name,'save_marketing_destination')
    assert.equal(input.p_id,'post')
    assert.equal(input.p_revision,1)
    assert.deepEqual(input.p_input,{action:'record',url})
    writes++
    delivery={...delivery,state:'delivered',revision:2,result_url:url}
    return {data:delivery}
  }}
  const modules = {react:React,'react-router-dom':{Link:({to,children})=>createElement('a',{href:to},children)},
    '../lib/supabase.js':{supabase:fixture},'../data/creativeWorkLinks.js':creativeLinks,
    './DesignSourceAssignment.jsx':({projectId,kind,sourceId})=>{
      assert.deepEqual([projectId,kind,sourceId],[scope.projectId,scope.recordKind,scope.recordId]);return null
    },'../data/marketingDestinationDelivery.js':routes}
  const code = transformSync(readFileSync(new URL('../components/MarketingDestinationPanel.jsx',import.meta.url),'utf8'),{
    loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'
  }).code
  const module = {exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],module,module.exports,React)
  const Panel = module.exports.default
  const root = createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
  const mount = key=>act(async()=>root.render(createElement(Panel,{key,initialOpen:true,...scope})))
  const props = node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]
  await mount('open')
  assert.match(env.container.textContent,/HomeSentra on Instagram/)
  const record=elements(env.container,'button').find(b=>b.textContent==='Record published link')
  await act(async()=>props(record).onClick())
  await act(async()=>props(elements(env.container,'input')[0]).onChange({target:{value:url}}))
  await act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))
  assert.match(env.container.textContent,/Delivered/)
  await mount('reopened')
  const proof=elements(env.container,'a').find(a=>a.textContent==='View published result')
  assert.equal(proof.getAttribute('href'),url)
  assert.equal(writes,1)
  assert.ok(reads>=3)
})

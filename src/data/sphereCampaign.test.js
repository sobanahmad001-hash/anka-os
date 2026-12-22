import test from 'node:test'
import assert from 'node:assert/strict'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

async function mount(t,path,rpc,props){
 const env=mountedEnvironment()
 const saved=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT'].map(k=>[k,globalThis[k]]))
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
 const root=createRoot(env.container)
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,saved)})
 const source=readFileSync(new URL(path,import.meta.url),'utf8')
 const {code}=transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'})
 const mod={exports:{}}
 new Function('require','module','exports','React',code)(id=>id==='react'?React:{supabase:{rpc}},mod,mod.exports,React)
 await act(async()=>root.render(React.createElement(mod.exports.default,props)))
 const button=name=>elements(env.container,'button').find(x=>x.textContent===name)
 return {container:env.container,button,click:async name=>{
  const target=button(name)
  assert.ok(target,name)
  await act(async()=>target[Object.keys(target).find(key=>key.startsWith('__reactProps$'))].onClick())
 }}
}

test('Sphere approval never sends, and a stale or offline release is blocked',async t=>{
 const calls=[]
 const data={service:true,version:'v1',copy:'Approved',allowed:true,segments:[],link:{campaign:'c',version_id:'v1',revision:7},
  campaign:{id:'c',state:'draft',body:'Approved',count:2,revision:7,sender:'team@example.test'}}
 const view=await mount(t,'../components/EmailHandoff.jsx',async(name,args)=>{
  assert.equal(name,'sphere_email');assert.equal(args.p_source,'work')
  calls.push(args.p_action)
  if(args.p_action==='approve'){
   assert.equal(args.p_input.revision,7)
   data.campaign.state='approved'
  }
  return {data:structuredClone(data)}
 },{row:{project:{project_id:'project'},kind:'project_task',sourceId:'work'}})
 await view.click('Approve this revision')
 assert.deepEqual(calls,[undefined,'approve'])
 assert.match(view.container.textContent,/Delivery offline · Reply sync offline/)
 assert.ok(view.button('Schedule approved campaign').hasAttribute('disabled'))
 data.version='v2'
 await view.click('Refresh campaign')
 assert.equal(view.button('Schedule approved campaign'),undefined)
 assert.match(view.container.textContent,/Copy or approval changed/)
})

test('Sales reads a single campaign reply before opening its matched contact, with no send',async t=>{
 const calls=[], opened=[]
 const view=await mount(t,'../apps/CampaignReplies.jsx',async(name,args)=>{
  assert.equal(name,'sales_campaign_inbox');calls.push(args.action)
  return {data:[{id:'reply',contact:'crm',subject:'Question',body:args.item?'Sample message':null}]}
 },{org:'org',manager:false,onContact:id=>opened.push(id)})
 assert.doesNotMatch(view.container.textContent,/Sample message/)
 await view.click('Read message')
 assert.match(view.container.textContent,/Sample message/)
 await view.click('Open contact')
 assert.deepEqual(opened,['crm'])
 assert.equal(view.button('Unsubscribe'),undefined)
 assert.ok(calls.every(action=>action==='list'))
})

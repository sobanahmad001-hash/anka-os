import test from 'node:test'
import assert from 'node:assert/strict'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import * as preview from './newsletterPreview.js'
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
 const layout={exports:{}}
 const layoutSource=readFileSync(new URL('../components/NewsletterLayout.jsx',import.meta.url),'utf8')
 const compiled=transformSync(layoutSource,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'})
 new Function('require','module','exports','React',compiled.code)(id=>id==='react'?React:preview,layout,layout.exports,React)
 const mod={exports:{}}
 new Function('require','module','exports','React',code)(id=>id==='react'?React:id==='./NewsletterLayout.jsx'?layout.exports:{supabase:{rpc}},mod,mod.exports,React)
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

test('HTML layout previews with no mailbox and saves a version without consent or release calls',async t=>{
 const calls=[]
 const data={project_name:'Demo',owner:true,allowed:false,service:true,version:null,segments:[]}
 const view=await mount(t,'../components/EmailHandoff.jsx',async(name,args)=>{
  assert.equal(name,'sphere_email')
  if(args.p_action==='layout'){
   const {design,layout_revision,format}=args.p_input
   assert.equal(layout_revision,0)
   assert.equal(design.headline,'News')
   assert.equal(format,'html')
   assert.ok(!('body' in design))
   data.layout={format,revision:1,design,version:null}
  }
  calls.push(args.p_action)
  return {data:structuredClone(data)}
 },{row:{project:{project_id:'project'},kind:'project_task',sourceId:'work',title:'News'}})
 await view.click('Branded HTML')
 const frame=()=>elements(view.container,'iframe')[0]
 assert.equal(frame().getAttribute('sandbox'),'')
 assert.equal(frame().getAttribute('width'),'600')
 await view.click('Phone')
 assert.equal(frame().getAttribute('width'),'360')
 assert.match(view.container.textContent,/Sample copy only/)
 await view.click('Save newsletter layout')
 assert.match(view.container.textContent,/Newsletter preview saved/)
 data.version='v1';data.copy='Approved copy';data.allowed=true
 await view.click('Refresh campaign')
 assert.match(view.container.textContent,/approved copy changed/)
 assert.equal(view.button('Save draft for review'),undefined)
 await view.click('Plain text')
 assert.ok(view.button('Restore plain text'))
 assert.equal(view.button('Save draft for review'),undefined)
 assert.deepEqual(calls,[undefined,'layout','read'])
})

test('HTML review binds the layout and keeps scheduling offline without the HTML worker',async t=>{
 const calls=[]
 const data={project_name:'Demo',html_supported:true,service:true,version:'v1',copy:'Approved',allowed:true,segments:[],
  worker:new Date().toISOString(),inbox:new Date().toISOString(),
  layout:{format:'html',revision:4,version:'v1',design:preview.newsletterDefaults('Demo','News')},
  link:{version_id:'v1',revision:7,layout_revision:3},
  campaign:{id:'c',state:'draft',body:'Approved',count:2,revision:7,sender:'team@example.test'}}
 const view=await mount(t,'../components/EmailHandoff.jsx',async(name,args)=>{
  assert.equal(name,'sphere_email')
  calls.push(args.p_action)
  if(args.p_action==='approve'){
   assert.equal(args.p_input.layout_revision,4)
   assert.equal(args.p_input.format,'html')
   data.campaign.state='approved'
  }
  return {data:structuredClone(data)}
 },{row:{project:{project_id:'project'},kind:'project_task',sourceId:'work'}})
 assert.equal(view.button('Approve this revision'),undefined)
 data.link.layout_revision=4
 await view.click('Refresh campaign')
 await view.click('Approve this revision')
 assert.ok(view.button('Schedule approved campaign').hasAttribute('disabled'))
 assert.deepEqual(calls,[undefined,'read','approve'])
})

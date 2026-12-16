import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {elements,mountedEnvironment} from './testSupport/designVideoDom.js'
import {pageWorkspacePath} from './websitePageWorkspace.js'

function component(file,dependencies){
  const code=transformSync(readFileSync(new URL('../components/'+file,import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(key=>key==='react'?React:dependencies[key],mod,mod.exports,React)
  return mod.exports.default
}

function mount(t){
  const env=mountedEnvironment(),root=createRoot(env.container)
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]
  const nodes=tag=>elements(env.container,tag)
  return {root,nodes,props,text:()=>env.container.textContent}
}
test('owner reviews all wording and explicitly records exact private draft evidence',async t=>{
  const ui=mount(t)
  const calls=[],writes=[]
  const state={package:'package-a',target:'site-a',state:'qa'}
  const current={...state,eligible:true,source:'source-2',qa:'design-qa-3',approval:'approval-1',post:7,
    desktop:['Heading','Full desktop legal disclosure'],mobile:['Heading','Full mobile legal disclosure'],
    copy:{id:'work-2',body:'Original Work copy including all disclosures'},seo:{id:'seo-1',title:'Page title',description:'Saved description'},review_note:'Checked desktop and mobile.'}
  let result={data:current}
  const supabase={rpc(name,args){calls.push([name,args]);return {abortSignal:async()=>result}}}
  const View=component('ReviewedWordPressDraft.jsx',{'../lib/supabase.js':{supabase}})
  const render=()=>act(async()=>ui.root.render(createElement(View,{state,pageId:'about',projectId:'project',run:(...args)=>writes.push(args)})))
  const open=()=>act(async()=>ui.props(ui.nodes('button')[0]).onClick())
  const submit=()=>ui.props(ui.nodes('button').find(b=>b.textContent==='Record Work QA for this draft'))
  await render()
  assert.equal(calls.length,0)
  await open()
  assert.deepEqual(calls[0],['sphere_reviewed_draft',{p_project:'project',p_page:'about'}])
  for(const text of [current.copy.body,current.desktop[1],current.mobile[1],current.review_note,'SEO saved in Anka','Saved description'])assert.ok(ui.text().includes(text))
  assert.ok(submit().disabled)
  assert.equal(ui.nodes('input').length,8)
  await act(async()=>ui.props(ui.nodes('textarea')[0]).onChange({target:{value:'Reviewed the quote flow and both layouts.'}}))
  for(const box of ui.nodes('input'))await act(async()=>ui.props(box).onChange({target:{checked:true}}))
  assert.ok(!submit().disabled)
  await act(async()=>submit().onClick())
  assert.deepEqual(writes,[['qa',{method:'signed_wordpress_draft',source:'source-2',qa:'design-qa-3',approval:'approval-1',copy:'work-2',seo:'seo-1',checks:{wording:true,desktop:true,mobile:true,fonts:true,media:true,links:true,forms:true,seo_saved:true},note:'Reviewed the quote flow and both layouts.'}]])
  result={data:{...current,package:'old'}}
  await open()
  assert.match(ui.text(),/changed/)
  assert.ok(!ui.text().includes(current.copy.body))
  result={data:{...current,eligible:false,copy:null}}
  await open()
  assert.match(ui.text(),/Save the page’s wording/)
  assert.equal(ui.nodes('input').length,0)
  result={data:null}
  await open()
  assert.match(ui.text(),/No current reviewed WordPress draft/)
  result={error:{code:'42501'}}
  await open()
  assert.match(ui.text(),/could not be opened/)
})
test('signed WordPress evidence continues in the exact page’s existing WordPress workflow',async t=>{
  const ui=mount(t)
  const View=component('WebsiteManagerControls.jsx',{'../lib/supabase.js':{},'../data/websiteRender.js':{},'../data/websitePageWorkspace.js':{pageWorkspacePath}})
  const state={state:'release',granted:true,approved:true,evidence:{authorize:{id:'A'},qa:{method:'signed_wordpress_draft'}},engagement_id:'E',project_id:'P',page_id:'About'}
  await act(async()=>ui.root.render(createElement(View,{state})))
  assert.equal(ui.props(ui.nodes('a')[0]).href,pageWorkspacePath('P','About','design'))
  assert.equal(ui.nodes('button').length,0)
  await act(async()=>ui.root.render(createElement(View,{state:{...state,state:'verification'}})))
  assert.match(ui.text(),/Refresh the publication receipt/)
  await act(async()=>ui.root.render(createElement(View,{state:{...state,state:'verification',signed_seo_post:{post_id:77}}})))
  assert.match(ui.text(),/Review live SEO/)
  assert.match(ui.text(),/Verify SEO and page health/)
  assert.doesNotMatch(ui.text(),/Publish reviewed version/)
  await act(async()=>ui.root.render(createElement(View,{state:{...state,granted:false}})))
  assert.equal(ui.nodes('a').length,0)
})

test('ordinary page evidence offers owners both layout transcripts before a Work version exists',async t=>{
  const ui=mount(t)
  const state={provider:'wordpress',state:'implementation',approved:false,can_review_signed_draft:true,package:'P',target:'T'}
  const stub=()=>null,seen=[]
  let allowed=true
  const supabase={rpc(name,args){
    seen.push([name,args])
    return {abortSignal:async()=>name==='sphere_delivery_evidence'?{data:{...state,can_review_signed_draft:allowed}}:
      {data:{...state,post:12,copy:null,desktop:['Desktop disclosure'],mobile:['Mobile disclosure'],eligible:false}}}
  }}
  const deps={'../lib/supabase.js':{supabase}}
  const Panel=component('ReviewedWordPressDraft.jsx',deps)
  const View=component('SphereDeliveryEvidence.jsx',{...deps,'./ReviewedWordPressDraft.jsx':Panel,'./WebsiteManagerControls.jsx':stub})
  const open=key=>act(async()=>ui.root.render(createElement(View,{key,projectId:'project',sourceId:'about',kind:'page'})))
  await open('owner')
  const trigger=ui.nodes('button').find(b=>b.textContent==='Compare with reviewed WordPress draft')
  assert.ok(trigger)
  await act(async()=>ui.props(trigger).onClick())
  assert.match(ui.text(),/Desktop disclosure/)
  assert.match(ui.text(),/Mobile disclosure/)
  assert.match(ui.text(),/Save the page’s wording/)
  assert.equal(ui.nodes('input').length,0)
  allowed=false
  await open('contributor')
  assert.ok(!ui.text().includes('Compare with reviewed WordPress draft'))
  assert.equal(seen.filter(([name])=>name==='sphere_reviewed_draft').length,1)
})

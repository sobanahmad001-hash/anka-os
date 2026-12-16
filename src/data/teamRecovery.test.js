import test from 'node:test'
import assert from 'node:assert/strict'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import {linkedWork,updateLink,queueState} from './teamNavigation.js'

test('assignment links exclude private filters and restore queue preferences per user and view',t=>{
  const previous={window:globalThis.window,sessionStorage:globalThis.sessionStorage}
  const stored=new Map()
  const location={href:'https://example.test/team?other=1'}
  const history={pushState:(_state,_title,url)=>{location.href=url.href}}
  Object.assign(globalThis,{window:{location,history},sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)}})
  t.after(()=>Object.assign(globalThis,previous))
  const state={scope:'a',query:'private filter',scroll:181}
  queueState('me','studio','My Day',state)
  updateLink('studio','My Day','studio/a/page/one')
  assert.deepEqual(linkedWork(),{mode:'studio',screen:'My Day',key:'studio/a/page/one'})
  assert.ok(location.href.includes('other=1')&&!location.href.includes('private'))
  assert.deepEqual(queueState('me','studio','My Day'),state)
  assert.deepEqual(queueState('you','studio','My Day'),{})
  assert.deepEqual(queueState('me','studio','Calendar'),{})
  updateLink('studio','My Day','')
  assert.equal(linkedWork().key,'')
})

test('recover draft on remount, detect stale versions, preserve other users, clear on logout and degrade gracefully',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT,sessionStorage:globalThis.sessionStorage}
  const store=new Map()
  const sessionStorage={get length(){return store.size},key:i=>Array.from(store.keys())[i],getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage})
  const code=transformSync(readFileSync(new URL('../hooks/useWorkingDraft.js',import.meta.url),'utf8'),{format:'cjs'}).code
  const mod={exports:{}}
  let actor='one',value
  new Function('require','module','exports',code)(id=>id==='react'?React:{useAuth:()=>({user:{id:actor}})},mod,mod.exports)
  const {useWorkingDraft,clearWorkingDrafts}=mod.exports
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  function Editor({version}){
    value=useWorkingDraft('project/page/1','baseline',version)
    return null
  }
  const show=async (key,version=1)=>act(async()=>root.render(createElement(Editor,{key,version})))
  await show(1)
  await act(async()=>value.setValue('unfinished'))
  assert.equal(value.stored,true)
  actor='two'
  await show(2)
  assert.equal(value.value,'baseline')
  await act(async()=>value.setValue('unrelated'))
  actor='one'
  await show(3,2)
  assert.equal(value.value,'unfinished')
  assert.equal(value.conflict,true)
  await act(async()=>value.keep())
  assert.equal(value.conflict,false)
  await show(4,2)
  assert.equal(value.conflict,false)
  clearWorkingDrafts(actor)
  await show(5,2)
  assert.equal(value.value,'baseline')
  actor='two'
  await show(6)
  assert.equal(value.value,'unrelated')
  sessionStorage.setItem=()=>{throw Error('quota')}
  await act(async()=>value.setValue('memory only'))
  assert.equal(value.stored,false)
  await show(7)
  assert.equal(value.value,'memory only')
  await act(async()=>value.discard())
  assert.equal(value.value,'baseline')
})

test('recover private work across sessions, preserve concurrent drafts and deny revoked restores',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT,sessionStorage:globalThis.sessionStorage}
  const store=new Map()
  const sessionStorage={get length(){return store.size},key:i=>Array.from(store.keys())[i],getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
  let flush
  env.window.addEventListener=(name,fn)=>{if(name==='pagehide')flush=fn}
  env.window.removeEventListener=()=>{}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage})
  const code=transformSync(readFileSync(new URL('../hooks/useWorkingDraft.js',import.meta.url),'utf8'),{format:'cjs'}).code
  const mod={exports:{}}
  const actor='00000000-0000-4000-8000-000000000001'
  const scope='brief/00000000-0000-4000-8000-000000000002/page/00000000-0000-4000-8000-000000000003/form'
  let draft,denied=false,remote={body:null,stamp:null,token:null}
  const calls=[]
  const supabase={rpc:async(name,input)=>{
    calls.push([name,input])
    if(denied)return {error:{code:'42501'}}
    if(input.p_action==='read')return {data:remote}
    if(input.p_previous!==remote.token)return {data:{...remote,conflict:true}}
    remote={body:input.p_body,stamp:input.p_stamp,token:String(calls.length)}
    return {data:remote}
  }}
  const deps={react:React,'../lib/supabase':{supabase},'../context/AuthContext':{useAuth:()=>({user:{id:actor,app_metadata:{workspace_scope:'design'}}})}}
  new Function('require','module','exports',code)(id=>deps[id],mod,mod.exports)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  function Editor({version}){
    draft=mod.exports.useWorkingDraft(scope,{copy:'Shared'},version)
    return null
  }
  const show=async (key,version='base')=>act(async()=>root.render(createElement(Editor,{key,version})))
  await show(1)
  assert.equal(calls[0][0],'sphere_private_draft')
  assert.equal(calls[0][1].p_actor,actor)
  assert.equal(calls[0][1].p_slot,'form')
  await act(async()=>{draft.setValue({copy:'My draft'});flush()})
  assert.equal(remote.body.copy,'My draft')
  store.clear()
  await show(2,'new base')
  assert.equal(draft.value.copy,'My draft')
  assert.equal(draft.conflict,true)
  await act(async()=>{draft.keep();flush()})
  assert.equal(remote.stamp,JSON.stringify('new base'))
  remote={...remote,token:'other',body:{copy:'Changed on phone'}}
  await act(async()=>{draft.setValue({copy:'Changed on laptop'});flush()})
  assert.equal(draft.remote.other.value.copy,'Changed on phone')
  assert.equal(draft.value.copy,'Changed on laptop')
  await act(async()=>draft.remote.restore())
  assert.equal(draft.value.copy,'Changed on phone')
  await act(async()=>draft.clear())
  assert.equal(remote.body,null)
  await act(async()=>{draft.setValue({copy:'Pending edit'});flush()})
  denied=true
  await show(3)
  assert.equal(draft.value.copy,'Shared')
  assert.match(draft.remote.message,/access changed/i)
})

test('handoff opens only the currently actionable assignment and resolving leaves work untouched',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const code=transformSync(readFileSync(new URL('../components/TeamHandoffs.jsx',import.meta.url),'utf8'),{
    format:'cjs',loader:'jsx',jsxFactory:'React.createElement',
  }).code
  const mod={exports:{}}
  const notice={id:'a',project:'p',kind:'page',source:'home',created:'2026-12-14T12:00:00Z'}
  const rows=[{actionable:true,key:'design/p/project_task/123',kind:'page',project:{project_id:'p',project_name:'Project'},sourceId:'home',card:{title:'Homepage'},nextAction:'Open brief'}]
  const calls=[]
  const supabase={rpc:async(name,input)=>{
    calls.push([name,input?.p_action,input?.p_id])
    if(input?.p_action==='resolve')return {data:[]}
    return {data:[{...notice,read:input?.p_action==='read'}, {...notice,id:'b',source:'unassigned'}]}
  }}
  new Function('require','module','exports','React',code)(id=>id==='react'?React:{supabase},mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const selected=[]
  await act(async()=>root.render(createElement(mod.exports.default,{rows,mode:'design',select:key=>selected.push(key)})))
  assert.match(env.container.textContent,/1 unread · 1 open/)
  const click=idx=>act(async()=>{
    const b=elements(env.container,'button')[idx]
    await b[Object.keys(b).find(k=>k.startsWith('__reactProps$'))].onClick()
  })
  await click(0)
  assert.deepEqual(selected,['design/p/project_task/123'])
  assert.match(env.container.textContent,/0 unread · 1 open/)
  await click(1)
  assert.doesNotMatch(env.container.textContent,/Homepage/)
  assert.equal(rows[0].actionable,true)
  assert.deepEqual(calls.slice(1),[['sphere_handoffs','read','a'],['sphere_handoffs','resolve','a']])
})

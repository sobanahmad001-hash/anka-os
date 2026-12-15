import test from 'node:test'
import assert from 'node:assert/strict'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/designVideoDom.js'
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

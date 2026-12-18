import * as sharedWorkshop from './sharedWorkshop.js'
import * as workshopFiles from './workshopFiles.js'
import * as workshop from './teamWorkshop.js'
import * as studio from './studioTimeline.js'
import * as visuals from './workshopVisuals.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import * as assistant from './teamAssistant.js'
import Markdown from 'react-markdown'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'

test('team work keeps chat scoped, recovers an interrupted AI response, and separates comments from approvals',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const detail={project:'Home',organization_id:'org',title:'Homepage',stamp:{copy_version:3},
    models:[{id:'model',label:'Example'}],thread:[{id:'a',name:'Designer',body:'New frame',unread:true}],
    participants:[{id:'person',name:'Designer'}],questions:[],activity:[{request_id:'r',action:'changes_design',reason:'Increase contrast'}]}
  const submissions=[]
  const supabase={async rpc(name,{p_project,p_kind,p_source,p_action,p_input}){
    assert.equal(name,'team_work_collaboration')
    assert.deepEqual([p_project,p_kind],['p','page'])
    if(p_source!=='home') return {error:{message:'Denied'}}
    if(p_action==='read') return {data:structuredClone(detail)}
    if(p_action==='prepare'){
      assert.deepEqual(p_input.stamp,{copy_version:3})
      detail.questions.push({id:p_input.id,message_id:'m',body:p_input.body,stamp:detail.stamp})
      return {data:{message_id:'m',dispatch_request_id:'request',organization_id:'org'}}
    }
    if(p_action==='seen'){detail.thread[0].unread=false;return {data:true}}
    if(p_action==='post'){
      assert.equal(p_input.reply_to,'a')
      assert.equal(p_input.mention,'person')
      detail.thread.push({...p_input,mine:true})
      return {data:{id:p_input.id}}
    }
    assert.fail('Unexpected action '+p_action)
  }}
  const runner={async run(input){
    submissions.push(input)
    assert.deepEqual(input.team_work,{kind:'page',source_id:'home'})
    if(!input.recover_only) throw Error('Lost connection')
    detail.questions[0].answer='Saved answer'
  }}
  const proposals=[]
  const selections=new Map()
  let input
  const modules={react:React,'../data/sharedWorkshop.js':sharedWorkshop,'../data/workshopFiles.js':workshopFiles,'../data/teamWorkshop.js':workshop,'./WorkshopInput.jsx':props=>{input=props;return props.children},'../data/studioTimeline.js':studio,'../data/workshopVisuals.js':visuals,'react-markdown':Markdown,'../data/teamAssistant.js':assistant,
    '../hooks/workTools.js':{FileRecovery:React.createContext(selections),useWorkTools:()=>({mode:'studio',suggest:p=>proposals.push(p),readEditor:()=>({selection:'A snippet',editable:true})})},
    '../hooks/useWorkingDraft.js':{useWorkingDraft:(_key,initial)=>{
      const [value,setValue]=React.useState(initial)
      return {value,setValue,clear:()=>setValue(initial)}
    }},'../lib/supabase':{supabase},'../context/AuthContext':{useAuth:()=>({user:{id:'fixture'}})},
    '../data/contextChatRunnerTransport.js':{createContextChatRunnerRepository:()=>runner}}
  const code=transformSync(readFileSync(new URL('../components/TeamCollaboration.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const click=text=>act(async()=>props(elements(env.container,'button').find(b=>b.textContent===text)).onClick())
  const enter=(value,tag='textarea')=>act(async()=>props(elements(env.container,tag)[0]).onChange({target:{value}}))
  const send=()=>act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))
  const render=sourceId=>act(async()=>root.render(createElement(mod.exports.default,{projectId:'p',kind:'page',sourceId})))
  await render('home')
  const file={id:'file1',file:{name:'sample.docx',size:1024}}
  await act(async()=>{input.setFiles([file]);input.setAnalyze(false)})
  await render('other')
  assert.doesNotMatch(env.container.textContent,/Restore file selection/)
  await render('home')
  assert.match(env.container.textContent,/Restore file selection/)
  assert.deepEqual(input.files,[])
  await click('Restore file selection')
  assert.deepEqual(input.files,[file])
  assert.equal(input.analyze,false)
  await act(async()=>input.setFiles([]))
  assert.equal(selections.size,0)
  await click('Improve selection')
  assert.match(props(elements(env.container,'textarea')[0]).value,/A snippet/)
  assert.equal(submissions.length,0)
  await enter('Draft a headline')
  await send()
  assert.match(env.container.textContent,/Lost connection/)
  await click('Check saved reply')
  assert.match(env.container.textContent,/Saved answer/)
  assert.deepEqual(submissions.map(s=>[s.message_id,!!s.recover_only]),[['m',false],['m',true]])
  await click('Preview in editor')
  assert.deepEqual(proposals.map(p=>[p.target,p.text]),[['copy','Saved answer']])
  assert.equal(submissions.length,2)
  await click('Team discussion (1)')
  await click('Reply')
  await enter('person','select')
  await enter('Looks good')
  await send()
  assert.equal(detail.thread[0].unread,false)
  assert.match(env.container.textContent,/Looks good/)
  assert.doesNotMatch(env.container.textContent,/Saved answer/)
  await click('Activity')
  assert.match(env.container.textContent,/Increase contrast/)
  assert.doesNotMatch(env.container.textContent,/Approved/)
  await render('other')
  assert.match(env.container.textContent,/unavailable/)
  assert.doesNotMatch(env.container.textContent,/Saved answer|Looks good|Increase contrast/)
})

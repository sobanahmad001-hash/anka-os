import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import * as channels from './projectChatChannels.js'
import * as recovery from './projectChatRecovery.js'
const code=transformSync(readFileSync(new URL('../components/ProjectSharedChat.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]||{}
const nodes=node=>[node,...node.childNodes.flatMap(nodes)]
test('mounted channels preserve unsent drafts and keep an in-flight send on its original project',async t=>{
 const env=mountedEnvironment(),keys=['window','document','IS_REACT_ACT_ENVIRONMENT','sessionStorage'],old=Object.fromEntries(keys.map(k=>[k,globalThis[k]])),entries=new Map()
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:{getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)}})
 const module={exports:{}},calls=[];let release,project='first',channel='website'
 const repository={read:async scope=>({...scope,messages:[],has_older:false}),send:(scope,request)=>{calls.push({scope,request});return new Promise(resolve=>{release=resolve})}}
 const modules={react:React,'react-router-dom':{Link:({children,to})=>React.createElement('a',{href:to},children)},'../data/projectChatChannels.js':channels,'../data/projectChatRecovery.js':recovery,'../data/projectSharedChatRepository.js':{projectSharedChat:repository},'../data/projectDeliveryContext.js':{projectDeliveryContext:()=>({records:[],counts:{complete:0,total:0}})}}
 modules['./ProjectSharedAiAction.jsx']={__esModule:true,default:()=>null}
 new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
 const root=createRoot(env.container)
 const render=()=>root.render(React.createElement(module.exports.default,{key:project+channel,workspace:{project:{id:project,organization_id:'org'}},actorId:'actor',channel,repository,onChannel:value=>{channel=value;render()}}))
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,old)})
 const find=(tag,label)=>nodes(env.container).find(n=>n.tagName===tag&&(!label||n.textContent===label))
 await act(async()=>render())
 await act(async()=>props(find('TEXTAREA')).onChange({target:{value:'Keep this Website draft'}}))
 await act(async()=>props(find('BUTTON','Marketing')).onClick())
 assert.equal(props(find('TEXTAREA')).value,'')
 await act(async()=>props(find('BUTTON','Website')).onClick())
 assert.equal(props(find('TEXTAREA')).value,'Keep this Website draft')
 let send
 await act(async()=>{send=props(find('FORM')).onSubmit({preventDefault(){}})})
 assert.equal(calls.length,1);assert.equal(calls[0].scope.projectId,'first')
 project='second';await act(async()=>render())
 assert.equal(props(find('TEXTAREA')).value,'')
 await act(async()=>{release({});await send})
 assert.equal(calls.length,1);assert.equal(props(find('TEXTAREA')).value,'')
 assert.equal(calls[0].request.body,'Keep this Website draft')
})

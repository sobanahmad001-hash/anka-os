import test from 'node:test'
import assert from 'node:assert/strict'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {createServer} from 'vite'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
const all=n=>[n,...n.childNodes.flatMap(all)],props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
test('explicit pixel size persists on reopen and stale capabilities cannot silently replace it',async t=>{
 const env=mountedEnvironment(),before={},saved=new Map(),storage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)}
 for(const [key,value] of Object.entries({document:env.document,window:env.window,Event:env.window.Event,Node:env.window.Node,HTMLElement:env.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:storage,localStorage:storage})){before[key]=globalThis[key];globalThis[key]=value}
 const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent'}),root=createRoot(env.container)
 t.after(async()=>{await act(async()=>root.unmount());await vite.close();Object.assign(globalThis,before)})
 const {default:Panel}=await vite.ssrLoadModule('/src/components/DesignUnifiedMediaComposer.jsx')
 const request={organization_id:'org',context:{kind:'private',id:'chat'},creative_brief_version_id:'version',connector_connection_id:'connector',provider:'openai',model_id:'gpt-image-1.5',settings:{size:'1024x1024',quality:'medium',background:'opaque',output_format:'png'},output_count:1,input_versions:[],prompt_checksum:'a'.repeat(64)}
 let sizes=['1024x1024','1536x1024'],providerCalls=0
 const studio={listMediaChoices:async()=>({choices:[{id:'one',label:'OpenAI Image 1.5',kind:'image',selection:request,configurations:sizes.map(size=>({request:{...request,settings:{...request.settings,size}},valid_until:new Date(Date.now()+60000).toISOString()}))}]}),generateMediaRequest:async()=>{providerCalls++;throw Error('Unexpected provider request')}}
 const input={studio,mode:'image',organizationId:'org',userId:'actor',context:request.context,brief:{id:'brief',frozen_version_id:'version'}}
 const field=label=>all(env.container).find(n=>props(n)?.['aria-label']===label),button=text=>all(env.container).find(n=>n.tagName==='BUTTON'&&n.textContent===text)
 await act(async()=>root.render(createElement(Panel,{...input,key:'first'})))
 assert.match(env.container.textContent,/Resolution: 1024 × 1024 px/)
 assert.equal(field('Model'),undefined)
 await act(async()=>props(field('Size / aspect ratio')).onChange({target:{value:JSON.stringify('1536x1024')}}))
 assert.match(env.container.textContent,/1536 × 1024 px/)
 await act(async()=>root.render(createElement(Panel,{...input,key:'reopen'})))
 assert.equal(props(field('Size / aspect ratio')).value,JSON.stringify('1536x1024'))
 sizes=['1024x1024']
 await act(async()=>props(button('Load available models')).onClick())
 assert.match(env.container.textContent,/1536 × 1024 px/)
 assert.equal(props(button('Generate')).disabled,true)
 assert.match(env.container.textContent,/preserved/)
 assert.equal(providerCalls,0)
})

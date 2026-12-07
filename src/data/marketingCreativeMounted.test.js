import test from 'node:test'
import assert from 'node:assert/strict'
import {act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {createServer} from 'vite'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
const props=node=>node?.[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]
async function mount(t,studio){
 const env=mountedEnvironment(),keys=['document','window','Event','Node','HTMLElement','IS_REACT_ACT_ENVIRONMENT'],prior=Object.fromEntries(keys.map(key=>[key,globalThis[key]]))
 Object.assign(globalThis,{document:env.document,window:env.window,Event:env.window.Event,Node:env.window.Node,HTMLElement:env.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true})
 const server=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent',plugins:[{name:'no-hosted-creative-access',enforce:'pre',resolveId(source){if(source.endsWith('/lib/supabase.js'))return '\0creative-client'},load(id){if(id==='\0creative-client')return 'export const supabase={rpc(){throw Error("Unexpected RPC")},from(){throw Error("Unexpected query")}}'}}]})
 const {default:Panel}=await server.ssrLoadModule('/src/components/MarketingCreativeLibrary.jsx'),root=createRoot(env.container)
 let current={studio,access:{read(){throw Error('Unexpected original fetch')}},organizationId:'org',engagementId:'project',serviceId:'design',signal:new AbortController().signal}
 t.after(async()=>{await act(async()=>root.unmount());await server.close();Object.assign(globalThis,prior)})
 async function render(next={}){current={...current,...next};await act(async()=>root.render(createElement(Panel,current)))}
 await render()
 return {env,render,async click(label){const button=elements(env.container,"button").find(node=>node.tagName==='BUTTON'&&node.textContent===label);assert.ok(button,label);await act(async()=>props(button).onClick())}}
}
test('library load is explicit and foreign rows fail closed',async t=>{
 let calls=0
 const ui=await mount(t,{async listMediaGenerations(){calls++;return {items:[{id:'job',operation_key:'op',status:'claimed',request:{organization_id:'other',context:{kind:'engagement',id:'project',service_id:'design'}}}],next:null}}})
 assert.equal(calls,0);await ui.click('Reload saved creatives');assert.equal(calls,1);assert.match(ui.env.container.textContent,/Could not verify/)
})
test('late old project result cannot appear after changing context',async t=>{
 let release
 const pending=new Promise(resolve=>release=resolve)
 const ui=await mount(t,{listMediaGenerations:()=>pending})
 const button=elements(ui.env.container,"button").find(node=>node.tagName==='BUTTON'&&node.textContent==='Reload saved creatives')
 await act(async()=>{void props(button).onClick()});await ui.render({engagementId:'other'})
 await act(async()=>release({items:[{id:'old',operation_key:'op',status:'claimed',request:{organization_id:'org',context:{kind:'engagement',id:'project',service_id:'design'}}}],next:null}))
 assert.doesNotMatch(ui.env.container.textContent,/Original request is processing/)
})

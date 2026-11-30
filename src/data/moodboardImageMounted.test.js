import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
const code=transformSync(readFileSync(new URL('../components/MoodboardImageReceipts.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
const nodes=node=>[node,...node.childNodes.flatMap(nodes)]
const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]||{}
async function mount(t,owner=true){
 const env=mountedEnvironment(),previous={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
 const calls=[],abort=new AbortController(),job={id:'job',status:'ready',operation_key:'same-operation',outputs:[{id:'job:0',checksum:'a'.repeat(64)}]}
 let saved=[]
 const rpc=async(_name,input)=>{
  calls.push(input)
  if(input.p_action==='record'&&!saved.length)saved=[{output_id:'job:0',checksum:'a'.repeat(64),source_card_id:'card',job}]
  if(input.p_action==='approve')saved=saved.map(row=>({...row,approved_at:'2026-11-30',approved_by:'owner'}))
  return {data:saved,error:null}
 }
 const module={exports:{}},modules={react:React,'../lib/supabase.js':{supabase:{rpc}},'../data/designWorkshopRepository.js':{designWorkshop:{forOrganization:()=>({})}},'../data/designGeneratedOriginal.js':{createGeneratedOriginalAccess:()=>({})},'./DesignGeneratedMediaResult.jsx':{__esModule:true,default:({job})=>React.createElement('p',null,'Original '+job.id)},'../context/AuthContext.jsx':{},'../context/OrganizationContext.jsx':{}}
 new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
 const root=createRoot(env.container)
 await act(async()=>root.render(React.createElement(module.exports.default,{project:{id:'project',organization_id:'org',owner_id:'owner'},actorId:owner?'owner':'reader',cardId:'card',cards:[{id:'target',project_id:'project',title:'Target card'},{id:'foreign',project_id:'another',title:'Foreign card'}],output:job,signal:abort.signal})))
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const find=label=>nodes(env.container).find(n=>n.tagName==='BUTTON'&&n.textContent===label)
 const click=async label=>{assert.ok(find(label),label);await act(async()=>props(find(label)).onClick())}
 return {env,calls,find,click,abort}
}
test('owner saves exact output, explicitly approves it, and reuses original on another project card',async t=>{
 const ui=await mount(t)
 assert.equal(ui.find('Approve this exact AI image'),undefined)
 await ui.click('Save image on this card')
 assert.equal(ui.find('Save image on this card'),undefined)
 assert.match(ui.env.container.textContent,/Awaiting owner approval/)
 await ui.click('Approve this exact AI image')
 assert.match(ui.env.container.textContent,/Owner approved/)
 assert.doesNotMatch(ui.env.container.textContent,/Foreign card/)
 const select=nodes(ui.env.container).find(n=>n.tagName==='SELECT')
 await act(async()=>props(select).onChange({target:{value:'target'}}))
 await ui.click('Reuse approved original');await ui.click('Reuse approved original')
 const writes=ui.calls.filter(c=>c.p_action!=='read')
 assert.deepEqual(writes.map(c=>c.p_action),['record','approve','reuse','reuse'])
 assert.ok(writes.every(c=>c.p_output==='job:0'&&c.p_operation==='same-operation'&&c.p_checksum==='a'.repeat(64)))
 assert.ok(writes.filter(c=>c.p_action==='reuse').every(c=>c.p_card==='target'))
})
test('read-only user sees no save, approval or reuse controls',async t=>{
 const ui=await mount(t,false)
 assert.equal(ui.find('Save image on this card'),undefined)
 assert.equal(ui.find('Approve this exact AI image'),undefined)
 assert.equal(ui.find('Reuse approved original'),undefined)
 assert.ok(ui.calls.every(c=>c.p_action==='read'))
})
test('aborted project scope rejects stale save before issuing RPC',async t=>{
 const ui=await mount(t);ui.abort.abort();await ui.click('Save image on this card')
 assert.ok(ui.calls.every(c=>c.p_action==='read'))
})


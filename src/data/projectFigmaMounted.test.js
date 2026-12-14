import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
const require=createRequire(resolve(process.env.FIGMA_TEST_DEPENDENCIES||'.','package.json'))
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client'),{transformSync}=require('esbuild')
const props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
async function fixture(t,{cardKey,invoke,rpc}={}){
 const env=mountedEnvironment(),calls=[],redirects=[]
 const prior=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT'].map(k=>[k,globalThis[k]]))
 env.window.location={search:'?connector=figma&figma=connected',assign:href=>redirects.push(href)}
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
 const settings={manage:true,revision:4,file:{id:'connection',file_key:'FixtureA',name:'Fixture'},choices:[]}
 const supabase={rpc:async(name,args)=>{calls.push({name,args});return rpc?rpc(name,args):{data:name==='set_work_figma_file'?{...settings,file:null,revision:5}:settings}},functions:{invoke:async(name,args)=>{calls.push({name,...args});return invoke?invoke(name,args):{data:{authorize_url:'https://www.figma.com/oauth?state=fixture'}}}}}
 const mod={exports:{}}
 const code=transformSync(readFileSync(new URL('../components/ProjectFigma.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 new Function('require','module','exports','React',code)(name=>name==='react'?React:{supabase},mod,mod.exports,React)
 const root=createRoot(env.container),project={id:'project-a',organization_id:'org'}
 const render=async p=>act(async()=>root.render(React.createElement(mod.exports.default,{project:p||project,cardKey,initiallyOpen:true})))
 await render();t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
 const click=async label=>act(async()=>props(elements(env.container,'button').find(n=>n.textContent===label)).onClick())
 const connect=async()=>{await act(async()=>props(elements(env.container,'input')[0]).onChange({target:{value:'https://figma.com/design/FixtureA'}}));await act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))}
 return {env,calls,redirects,click,connect,render}
}
test('project settings starts OAuth with exact binding revision and safe Figma URL',async t=>{
 const f=await fixture(t);await f.connect()
 assert.deepEqual(f.calls.at(-1).body,{org:'org',project:'project-a',revision:4,file_url:'https://figma.com/design/FixtureA'})
 assert.equal(f.redirects.length,1);assert.match(f.env.container.textContent,/Figma authorized for this project/)
})
test('unexpected authorization destination never navigates',async t=>{
 const f=await fixture(t,{invoke:async()=>({data:{authorize_url:'https://evil.invalid/oauth'}})})
 await f.connect();assert.equal(f.redirects.length,0);assert.match(f.env.container.textContent,/unexpected sign-in address/)
})
test('disconnect uses compare-and-set revision and explains preserved attachments',async t=>{
 const f=await fixture(t);await f.click('Disconnect design file')
 assert.deepEqual(f.calls.at(-1),{name:'set_work_figma_file',args:{p_org:'org',p_project:'project-a',p_revision:4,p_connection:null,p_file:null}})
 assert.match(f.env.container.textContent,/Existing attachments are kept/)
})
test('late connect result from previous project cannot redirect',async t=>{
 let finish;const f=await fixture(t,{invoke:()=>new Promise(r=>{finish=r})})
 await act(async()=>props(elements(f.env.container,'input')[0]).onChange({target:{value:'https://figma.com/design/FixtureA'}}))
 let pending;await act(async()=>{pending=props(elements(f.env.container,'form')[0]).onSubmit({preventDefault(){}})})
 await f.render({id:'project-b',organization_id:'org'});await act(async()=>{finish({data:{authorize_url:'https://www.figma.com/oauth'}});await pending})
 assert.equal(f.redirects.length,0)
})

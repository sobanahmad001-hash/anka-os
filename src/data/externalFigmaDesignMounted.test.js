import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {elements,mountedEnvironment} from './testSupport/designVideoDom.js'
import {pageWorkspacePath} from './websitePageWorkspace.js'

test('an owner reviews version-specific frames and wording before submitting for ordinary Work review',async t=>{
 const env=mountedEnvironment(),root=createRoot(env.container)
 const previous={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const calls=[],review={reference:{file:'Original',desktop:'1:1',mobile:'1:2',version:'234'},fingerprint:'checked',desktop:['Desktop words'],mobile:['Mobile words']}
 const supabase={functions:{invoke:async(name,{body})=>{calls.push([name,body]);return {data:body.action==='review-external-design'?review:{design:'version'}}}}}
 let membership={role:'contributor',organizationId:'org'}
 const deps={react:React,'../lib/supabase.js':{supabase},'../data/websitePageWorkspace.js':{pageWorkspacePath},
 '../context/OrganizationContext.jsx':{useOrganization:()=>({activeMembership:membership})}}
 const code=transformSync(readFileSync(new URL('../components/ExternalFigmaDesign.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
 const mod={exports:{}};new Function('require','module','exports','React',code)(k=>deps[k],mod,mod.exports,React)
 const render=()=>act(async()=>root.render(React.createElement(mod.exports.default,{project:{id:'p',organization_id:'org'},page:{id:'about'},row:{id:'original',evidence:{binding_revision:2}}})))
 const nodes=tag=>elements(env.container,tag),props=node=>node[Object.keys(node).find(k=>k.startsWith('__reactProps$'))]
 await render();assert.equal(nodes('button').length,0)
 membership={role:'system_owner',organizationId:'other'};await render();assert.equal(nodes('button').length,0)
 membership.organizationId='org';await render()
 await act(async()=>props(nodes('select')[0]).onChange({target:{value:'current'}}))
 await act(async()=>props(nodes('button')[0]).onClick())
 assert.match(env.container.textContent,/Desktop words/);assert.match(env.container.textContent,/Mobile words/)
 assert.deepEqual(nodes('a').map(a=>props(a).href),['1-1','1-2'].map(id=>'https://www.figma.com/design/Original?node-id='+id+'&version-id=234'))
 assert.equal(props(nodes('button')[1]).disabled,true)
 for(const box of nodes('input'))await act(async()=>props(box).onChange({target:{checked:true}}))
 await act(async()=>props(nodes('button')[1]).onClick())
 assert.equal(calls.length,2);assert.equal(calls[1][1].mode,'current');assert.equal(calls[1][1].client_required,true)
 assert.equal(calls[1][1].confirmed,true);assert.equal(calls[1][1].action,'record-external-design')
 assert.equal(props(nodes('a')[0]).href,pageWorkspacePath('p','about','content'))
})

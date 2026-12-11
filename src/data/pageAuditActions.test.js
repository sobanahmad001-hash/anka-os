import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import {inspectMarkup} from '../../supabase/functions/website-seo-audit/inspect.js'
import {summarizePageHealth} from './websitePageHealth.js'
const url='https://example.com/'
test('HTML checks distinguish external links, decorative alt, schema and actual issues',()=>{
 const analysis=inspectMarkup('<script type="application/ld+json">{"@type":"WebPage"}</script><main><h1>Heat</h1><h3>Visit</h3><a href="/shop">Shop</a><a href="https://other.com">More</a><img alt=""><img src="test"><!-- <img> --></main>',url)
 assert.equal(analysis.internal,1);assert.equal(analysis.external,1);assert.equal(analysis.empty,1);assert.equal(analysis.missing,1);assert.equal(analysis.schemas,1);assert.equal(analysis.skipped,1)
 const source={url,meta:{url,analysis,title:'Heat',description:'Heat advice',h1:'Heat'}}
 const group=summarizePageHealth({url,source,targets:[{query:'heat',role:'primary'}]}).aspects[1]
 assert.equal(group.issues,2)
 assert.equal(summarizePageHealth({url:url+'other',source}).aspects[1].status,'Not checked')
})
test('keyword edits preserve page scope and brief, display measured vs unknown, and hand off without publishing',async t=>{
 const env=mountedEnvironment(),previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
 const page={id:'page',url,revision:2,title:'Title',brief:'Keep this',path:'/'},project={id:'project',organization_id:'org'}
 const targets=['one','two'].map(query=>({query,locale:'en-GB',intent:'Research',role:'supporting'}))
 const calls=[]
 const supabase={rpc:async(name,args)=>{
  calls.push([name,args])
  if(name==='website_keywords_table')return {data:{page,total:2,items:[{query:'one',position:7.25,clicks:1,impressions:8,ctr:.125}],start:'2026-10-01',end:'2026-10-31'}}
  return {data:null}
 },functions:{invoke:async(name,args)=>{calls.push([name,args]);return {data:{state:'observed'}}}}}
 const code=transformSync(readFileSync(new URL('../components/PageAudit.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 const module={exports:{}}
 const imports={react:React,'../lib/supabase.js':{supabase},'../context/AuthContext.jsx':{useAuth:()=>({user:{id:'actor'}})},'../data/websitePageHealth.js':{summarizePageHealth},'./ProjectSharedAiAction.jsx':{__esModule:true,default:p=>React.createElement('p',null,p.initialPrompt)}}
 new Function('require','module','exports','React',code)(n=>imports[n],module,module.exports,React)
 const props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
 const click=label=>act(async()=>props(elements(env.container,'button').find(n=>n.textContent===label)).onClick())
 const root=createRoot(env.container)
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const mount=component=>act(async()=>root.render(React.createElement(component,{page,project,targets,row:{url},onSaved:()=>{}})))
 await mount(module.exports.PageKeywords)
 assert.match(env.container.textContent,/7.3/);assert.match(env.container.textContent,/Unmeasured/)
 await click('+ Add keyword')
 const fields=elements(env.container,'input').slice(-3)
 for(const [index,value] of ['three','Buy','en-GB'].entries())await act(async()=>props(fields[index]).onChange({target:{value}}))
 await act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))
 const save=calls.find(([n])=>n==='save_website_manual_page')[1]
 assert.equal(save.p_page.brief,'Keep this');assert.equal(save.p_revision,2);assert.equal(save.p_page.targets.length,3)
 await mount(module.exports.PageAudit)
 await click('Run SEO audit')
 assert.deepEqual(calls.find(([n])=>n==='website-seo-audit')[1].body,{action:'audit',org:'org',project:'project',page:'page'})
 const before=calls.length
 await click('Fix with Workshop')
 assert.match(env.container.textContent,/Draft SEO fixes/)
 assert.equal(calls.length,before)
})

import * as pageWorkspace from './websitePageWorkspace.js'
import * as brandGuidelineContext from './brandGuidelineContext.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import {summarizePageHealth} from './websitePageHealth.js'
import {recordedNextAction} from './projectWorkPipeline.js'

test('page SEO shows scoped evidence, keeps missing and obsolete indexation unknown, and rejects a late prior project read',async()=>{
 const env=mountedEnvironment(),keys=['window','document','IS_REACT_ACT_ENVIRONMENT'],previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]))
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
 let health=[],resolve
 const page={id:'page',url:'https://example.com/',mode:'targets',targets:[{query:'Planned term',role:'primary'}],brief:'Historical review\nNext action: Recheck title.'}
 const stub={__esModule:true,default:()=>null}
 const modules={react:React,'./PageAudit.jsx':{PageAudit:()=>null,PageKeywords:({targets})=>React.createElement('p',null,targets.map(t=>t.query).join(', '))},'./WebsitePageContent.jsx':stub,'../data/websitePageWorkspace.js':pageWorkspace,'./WebsitePageArticleLinks.jsx':stub,'./KeywordAssessment.jsx':stub,'./WebsiteSchemaReview.jsx':stub,'./WorkCardAssets.jsx':stub,'../data/workItemExperience.js':{workRecordPath:()=>''},'./WebsitePageDesign.jsx':{__esModule:true,default:()=>null},'./WebsitePageResearch.jsx':{__esModule:true,default:()=>null},'../lib/supabase.js':{supabase:{rpc:()=>new Promise(r=>{resolve=r})}},'./WebsitePageHealth.jsx':{usePageHealth:()=>({rows:health})},'./SearchConsole.jsx':{SearchConsolePage:()=>null},'./GoogleIndexInspection.jsx':{__esModule:true,default:()=>null},'../data/websitePageHealth.js':{summarizePageHealth},'../data/projectWorkPipeline.js':{recordedNextAction}}
 modules['../data/brandGuidelineContext.js']=brandGuidelineContext
 modules['./PageSeoPublication.jsx']=stub
 modules['./SphereDeliveryEvidence.jsx']={__esModule:true,default:({projectId,kind,sourceId})=>React.createElement('p',null,'Delivery evidence for '+[projectId,kind,sourceId].join('/'))}
 const module={exports:{}},code=transformSync(readFileSync(new URL('../components/PageSeoDetails.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
 const root=createRoot(env.container),render=(project,provided)=>root.render(React.createElement(module.exports.default,{project:{id:project,organization_id:'org'},pageId:'page',page:provided}))
 try{
  await act(async()=>render('first'))
  assert.match(env.container.textContent,/Loading page evidence/)
  const oldResolve=resolve
  await act(async()=>render('second',page))
  const findButton=(node,label)=>node.tagName==='BUTTON'&&node.textContent===label?node:node.childNodes.map(n=>findButton(n,label)).find(Boolean)
  const choose=async label=>{const node=findButton(env.container,label);assert.ok(node);await act(async()=>node.dispatchEvent(new env.window.Event('click',{bubbles:true})))}
  await choose('Brand context')
  const findLink=node=>node.tagName==='A'&&node.textContent==='Open website brand guidelines'?node:node.childNodes.map(findLink).find(Boolean)
  const brandLink=new URL(findLink(env.container).getAttribute('href'),'https://anka.example')
  assert.equal(brandLink.pathname,'/sphere/workspace/projects/second')
  assert.equal(brandLink.searchParams.get('designBranch'),'website-guidelines')
  assert.equal(brandLink.searchParams.get('fromPage'),page.id)
  await choose('WordPress & live verification')
  assert.equal(env.container.textContent.split('Delivery evidence for second/page/page').length-1,1)
  await choose('Keywords')
  assert.doesNotMatch(env.container.textContent,/Delivery evidence for/)
  assert.match(env.container.textContent,/Planned term/)
  await choose('Technical SEO')
  assert.match(env.container.textContent,/Manual index status unknown/)
  assert.match(env.container.textContent,/Recheck title/)
  health=[{id:'page',url:page.url,source:{url:'https://wrong.example/',meta:{title:'Wrong URL title'}},manual:{recheck_required:true,check:{checked_at:'2026-10-01',evidence:{indexed:true}}}}]
  await act(async()=>render('second',{...page}))
  assert.match(env.container.textContent,/Historical result: Indexed · recheck required/)
  assert.doesNotMatch(env.container.textContent,/Wrong URL title/)
  await act(async()=>oldResolve({data:{items:[{...page,targets:[{query:'Prior project leak'}]}]}}))
  assert.doesNotMatch(env.container.textContent,/Prior project leak/)
  health=[{id:'page',url:page.url,manual:{check:{checked_at:'2026-12-01',evidence:{indexed:false}}}}]
  await act(async()=>render('second',{...page}))
  assert.match(env.container.textContent,/Not indexed · recorded manual inspection/)
 }finally{await act(async()=>root.unmount());Object.assign(globalThis,previous)}
})

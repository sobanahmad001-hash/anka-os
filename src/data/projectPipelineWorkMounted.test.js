import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import * as pipeline from './projectWorkPipeline.js'
import * as stagePlan from './projectStagePlan.js'

test('saved plan without execution groups shows linked card evidence and page actions',async()=>{
  const env=mountedEnvironment()
  const previous={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const id=n=>'dd000000-0000-4000-8000-'+String(n).padStart(12,'0')
  const header={organization_id:id(1),project_id:id(2),engagement_id:id(3),plan_id:id(4),plan_version:1,state:'available',groups:[],bindings:[]}
  const workspace={project:{organization_id:id(1),id:id(2)},engagement:{id:id(3)}}
  let requested
  const modules={
    react:React,'react-router-dom':{Link:({children,to})=>React.createElement('a',{href:to},children)},
    '../lib/supabase.js':{supabase:{}},
    '../data/projectStagePlanRepository.js':{createProjectStagePlanRepository:()=>({read:async scope=>{requested=scope;return header}})},
    '../data/projectStagePlan.js':stagePlan,'../data/projectWorkPipeline.js':pipeline,
  }
  const code=transformSync(readFileSync(new URL('../components/ProjectPipelineWork.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
  const module={exports:{}}
  new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
  const rows=[
    {key:'engagement_work_item:one',title:'Approved guide',href:'/guide',status:'done',group:'Project',evidencePhase:'branding.identity'},
    {key:'page:two',title:'Services inventory',href:'/page-two',status:'existing',group:'Website',nextAction:'Review the updated sitemap.',manualSeoReview:{passed:true,date:'29 November 2026'}},
  ]
  const root=createRoot(env.container)
  try{
    await act(async()=>root.render(React.createElement(module.exports.default,{workspace,rows})))
    const text=env.container.textContent
    assert.deepEqual(requested,{organizationId:id(1),projectId:id(2),engagementId:id(3)})
    assert.match(text,/Saved plan v1/)
    assert.ok(text.indexOf('Branding & Design')<text.indexOf('Approved guide'))
    assert.ok(text.indexOf('Approved guide')<text.indexOf('Services inventory'))
    assert.match(text,/Card status · done/)
    assert.match(text,/No execution mapping/)
    assert.match(text,/Next action: Review the updated sitemap\./)
    assert.match(text,/Manual SEO sign-off · 0\/1 pages passed/)
    assert.match(text,/Inventory type · existing/)
    assert.match(text,/Marketing/)
  }finally{await act(async()=>root.unmount());Object.assign(globalThis,previous)}
})

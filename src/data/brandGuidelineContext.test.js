import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import {brandGuidelinePath,brandGuidelineReturn} from './brandGuidelineContext.js'
import {projectCalendarHref} from './marketingDestinationDelivery.js'

const asURL = route => new URL(route,'https://anka.example')

test('website guidance leads back to the exact page and brand tab',()=>{
  const guide=asURL(brandGuidelinePath('project-A','website',{pageId:'page-3'}))
  assert.equal(guide.pathname,'/sphere/workspace/projects/project-A')
  assert.equal(guide.searchParams.get('tab'),'branding-work')
  assert.equal(guide.searchParams.get('designBranch'),'website-guidelines')
  const back=asURL(brandGuidelineReturn('project-A','website',guide.searchParams).href)
  assert.equal(back.pathname,guide.pathname)
  assert.equal(back.searchParams.get('pipelineCard'),'page:page-3')
  assert.equal(back.searchParams.get('pageArea'),'brand')
  assert.equal(back.searchParams.has('designBranch'),false)
})

test('marketing activities return to both supported original work record types',()=>{
  for(const kind of ['project_task','engagement_work_item']){
    const guide=asURL(brandGuidelinePath('project-A','marketing',{recordId:'item-3',recordKind:kind}))
    assert.equal(guide.pathname,'/sphere/workspace/projects/project-A')
    assert.equal(guide.searchParams.get('designBranch'),'marketing-guidelines')
    assert.equal(brandGuidelineReturn('project-A','marketing',guide.searchParams).href,'/sphere/workspace/items/'+kind+'/item-3')
    assert.equal(brandGuidelineReturn('project-A','website',guide.searchParams),null)
  }
})

test('new calendar entries and malformed return inputs never create a record link',()=>{
  const fresh=asURL(brandGuidelinePath('project-A','marketing'))
  assert.equal(brandGuidelineReturn('project-A','marketing',fresh.searchParams),null)
  for(const query of ['fromActivityKind=engagement_work_item&fromActivity=..','fromActivityKind=unrecognized&fromActivity=id','return=https://example.com']){
    assert.equal(brandGuidelineReturn('project-A','marketing',new URLSearchParams(query)),null)
  }
  assert.equal(brandGuidelinePath('project-A','toString'),'')
})

test('the activity card shows its guideline link only for a matching saved activity',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  let result={organization_id:'org',project_id:'one',record_kind:'project_task',record_id:'activity',engagement_id:'engagement'}
  const modules={
    react:React,
    'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children)},
    '../data/brandGuidelineContext.js':{brandGuidelinePath},
    '../data/marketingDestinationDelivery.js':{projectCalendarHref},
    './MarketingLandingPage.jsx':{__esModule:true,default:()=>null},
    './MarketingDestinationPanel.jsx':{__esModule:true,default:()=>null},
    '../lib/supabase.js':{supabase:{rpc:async()=>({data:result})}},
  }
  const module={exports:{}}
  const code=transformSync(readFileSync(new URL('../components/MarketingActivityCard.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
  new Function('require','module','exports','React',code)(id=>modules[id],module,module.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const render=(projectId)=>act(async()=>root.render(React.createElement(module.exports.default,{organizationId:'org',projectId,recordKind:'project_task',recordId:'activity'})))
  const link=()=>elements(env.container,'a').find(element=>element.textContent==='Open marketing brand guidelines')
  await render('one')
  assert.equal(link().getAttribute('href'),brandGuidelinePath('one','marketing',{recordId:'activity',recordKind:'project_task'}))
  assert.equal(elements(env.container,'a').find(element=>element.textContent==='Open this activity in the calendar').getAttribute('href'),projectCalendarHref('one','project_task','activity'))
  await render('two')
  assert.equal(link(),undefined)
  assert.match(env.container.textContent,/scope changed/i)
})

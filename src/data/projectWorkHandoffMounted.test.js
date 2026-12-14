import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import * as manualBranding from './manualBranding.js'
import * as foundation from './projectBrandFoundation.js'
import * as pageWorkspace from './websitePageWorkspace.js'
import * as brandContext from './brandGuidelineContext.js'
import * as activities from './marketingActivities.js'
import * as calendar from './marketingActivityRepository.js'
import * as delivery from './marketingDestinationDelivery.js'
import * as pageHealth from './websitePageHealth.js'
import * as department from './departmentCards.js'

const source = readFileSync(new URL('../components/ProjectWorkHandoff.jsx', import.meta.url), 'utf8')
const code = transformSync(source, {loader:'jsx', format:'cjs', jsxFactory:'React.createElement'}).code
const project = {id:'project', organization_id:'org'}
const workspace = {project, engagement:{id:'engagement'}, deliverables:[]}
const rows = ['home','cctv'].map(id => ({
  key:'page:'+id, title:id, page:{id, path:id==='home'?'/':'/services/cctv/'},
}))
const activity = {record_kind:'project_task', record_id:'planned-post', title:'CCTV launch', status:'planned', metadata_version:1}
const subscribers = element => [element, ...element.childNodes.flatMap(subscribers)]

async function mount(t, response, options={}) {
  const env = mountedEnvironment()
  const previous = {window:globalThis.window, document:globalThis.document, IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis, {window:env.window, document:env.document, IS_REACT_ACT_ENVIRONMENT:true})
  const calls = []
  const client = {rpc(name,args) {
    calls.push({name,args})
    return {abortSignal:signal=>response(name,args,signal)}
  }}
  const module = {exports:{}}
  const dependencies = {
    react:React, 'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children)},
    '../data/marketingActivities.js':activities, '../lib/supabase.js':{supabase:client}, '../data/marketingActivityRepository.js':calendar,
    '../data/manualBranding.js':manualBranding, '../data/projectBrandFoundation.js':foundation,'../data/departmentCards.js':department,
    '../data/websitePageWorkspace.js':pageWorkspace, '../data/websitePageHealth.js':pageHealth,
    '../data/brandGuidelineContext.js':brandContext, '../data/marketingDestinationDelivery.js':delivery,
    './projectWorkHandoff.css':{},
  }
  new Function('require','module','exports','React',code)(name=>dependencies[name],module,module.exports,React)
  const root = createRoot(env.container)
  const props = {workspace, rows, selectedServices:['branding','website','marketing'], onSelect:()=>{}, ...options}
  const render = async query => {
    await act(async()=>root.render(React.createElement(module.exports.default,{...props,params:new URLSearchParams(query)})))
  }
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  await render('')
  const href = text => subscribers(env.container).find(n=>n.tagName==='A'&&n.textContent===text)?.getAttribute('href')
  return {render, href, calls, text:()=>env.container.textContent}
}

test('changing the selected page ignores its predecessor’s late response and keeps the independent activity available',async t=>{
  let pending, originalSignal
  const screen = await mount(t,(name,args,signal)=>{
    if(name==='marketing_activity_state') return {data:{organization_id:'org',project_id:'project',activities:[activity]}}
    if(name==='website_page_content_state') return {data:{approved:[]}}
    assert.equal(name,'website_page_health')
    const pageId=args.p_pages[0]
    if(pageId==='home') {
      originalSignal=signal
      return new Promise(resolve=>{pending=()=>resolve({data:[{id:'home',targets:[]}]})})
    }
    return {data:[{id:pageId,targets:[{query:'CCTV installer'}]}]}
  })
  assert.equal(screen.href('Open delivery in calendar'),delivery.projectCalendarHref('project','project_task','planned-post'))
  await screen.render('handoffPage=cctv')
  assert.equal(originalSignal.aborted,true)
  await act(async()=>pending())
  assert.equal(screen.href('Review page copy'),pageWorkspace.pageWorkspacePath('project','cctv','content'))
  assert.equal(screen.href('Review keyword targets'),undefined)
  assert(screen.calls.every(c=>c.args.p_org==='org'&&c.args.p_project==='project'))
  assert.equal(screen.calls.find(c=>c.name==='marketing_activity_state').args.p_engagement,'engagement')
})

test('a marketing read error leaves Website usable and a done brand card alone does not imply approval',async t=>{
  const savedFoundation={key:'engagement_work_item:brand',brandKind:'brand_statement',group:'Branding & Design',
    title:'Brand foundation',deliverableId:'v-doc',workStatus:'done'}
  const screen=await mount(t,(name,args)=>{
    if(name==='marketing_activity_state')return {error:{message:'Access unavailable'}}
    return {data:[{id:args.p_pages[0],targets:[]}]}
  },{rows:[savedFoundation,...rows]})
  assert.match(screen.text(),/no linked approval recorded/i)
  assert.match(screen.text(),/Calendar activities couldn’t be loaded/)
  assert.equal(screen.href('Open delivery in calendar'),undefined)
  assert.equal(screen.href('Review keyword targets'),pageWorkspace.pageWorkspacePath('project','home','keywords'))
})

test('hidden departments do not query their data',async t=>{
  const screen=await mount(t,()=>assert.fail('unexpected department query'),{selectedServices:['branding']})
  assert.deepEqual(screen.calls,[])
  assert.match(screen.href('Set up brand foundation'),/brandView=foundation/)
  assert.equal(screen.href('Open planning calendar'),undefined)
})

const build = (id,page='home')=>({id,evidence:{action:'website_figma_build',page_id:page,checksum:'hash-'+id}})
const approval = (version,page='home',checksum='hash-'+version)=>({
  evidence:{action:'website_figma_build_approval',page_id:page,version_id:version,checksum},
})
for (const [label,records,action,area] of [
  ['no page source',[build('other','cctv')],'Choose Figma frames for this page','design'],
  ['legacy native evidence only',[{id:'old',evidence:{design:{proposal:{}},page_id:'home'}}],'Choose Figma frames for this page','design'],
  ['older version approved',[approval('v1'),build('v2'),build('v1')],'Review the latest Figma version','design'],
  ['other page or different checksum',[approval('v2','cctv'),approval('v2','home','other'),build('v2')],'Review the latest Figma version','design'],
  ['current page and version approved',[approval('v2'),build('v2'),build('v1')],'Review On-page SEO','onpage'],
]) {
  test('page handoff with '+label,async t=>{
    const screen=await mount(t,(name,args)=>{
      if(name==='website_page_health')return {data:[{id:'home',targets:[{query:'fixture'}]}]}
      if(name==='website_page_content_state')return {data:{approved:[{version_id:'copy'}]}}
      assert.equal(name,'read_website_figma_builds')
      assert.deepEqual(args,{p_org:'org',p_project:'project',p_page:'home'})
      return {data:records}
    },{selectedServices:['website']})
    assert.equal(screen.href(action),pageWorkspace.pageWorkspacePath('project','home',area))
    assert.ok(screen.href('General brand guidelines'))
    assert.match(screen.text(),/Previously saved Anka designs/)
    assert.deepEqual(screen.calls.map(c=>c.name),['website_page_health','website_page_content_state','read_website_figma_builds'])
  })
}

test('selected calendar delivery and Workshop retain the item kind even when IDs coincide',async t=>{
  const kind='engagement_work_item', id=activity.record_id
  const screen=await mount(t,()=>({data:{organization_id:'org',project_id:'project',
    activities:[activity,{...activity,record_kind:kind,title:'Second activity'}]}}),{selectedServices:['marketing']})
  await screen.render('handoffActivity='+kind+':'+id)
  assert.equal(screen.href('Open delivery in calendar'),delivery.projectCalendarHref('project',kind,id))
  assert.equal(screen.href('Create or link media for this activity'),delivery.activityCreativeHref('project',kind,id))
  assert.equal(screen.href('Open shared assets for external originals'),'/sphere/workspace/projects/project?tab=outputs')
})

test('handoff counts saved calendar entries, keeps original planning work addressable, and prefers an authored entry for delivery',async t=>{
  const strategy={record_kind:'engagement_work_item',record_id:'strategy',title:'Marketing strategy',metadata_version:0,status:'planned',publish_date:'2026-12-15'}
  const listed=[strategy,activity]
  const screen=await mount(t,()=>({data:{organization_id:'org',project_id:'project',activities:listed}}),{selectedServices:['marketing']})
  assert.match(screen.text(),/1 calendar activity · 1 planning Work card/)
  assert.equal(screen.href('Open delivery in calendar'),delivery.projectCalendarHref('project',activity.record_kind,activity.record_id))
  await screen.render('handoffActivity=engagement_work_item:strategy')
  assert.equal(screen.href('Marketing strategy'),'/sphere/workspace/items/engagement_work_item/strategy')
  assert.equal(screen.href('Open delivery in calendar'),undefined)
  assert.equal(screen.href('Open planning calendar'),delivery.projectCalendarHref('project'))
})

test('a project with only ordinary Marketing work opens the planning calendar',async t=>{
  const work=[{record_kind:'project_task',record_id:'plan',title:'Marketing plan',metadata_version:0}]
  const screen=await mount(t,()=>({data:{organization_id:'org',project_id:'project',activities:work}}),{selectedServices:['marketing']})
  assert.match(screen.text(),/0 calendar activities · 1 planning Work card/)
  assert.equal(screen.href('Open delivery in calendar'),undefined)
  assert.equal(screen.href('Open planning calendar'),delivery.projectCalendarHref('project'))
})

test('a failed Figma read offers retry without treating missing evidence as a new version',async t=>{
  const screen=await mount(t,name=>{
    if(name==='website_page_health')return {data:[{id:'home',targets:[{query:'fixture'}]}]}
    if(name==='website_page_content_state')return {data:{approved:[{}]}}
    return {error:Error('unavailable')}
  },{selectedServices:['website']})
  assert.match(screen.text(),/Page progress couldn’t be loaded.*Retry/)
  assert.equal(screen.href('Choose Figma frames for this page'),undefined)
})

test('Work by priority opens the original scoped record and excludes completed and hidden-department work', async t=>{
  const items = [
    {key:'project_task:b',title:'Brand review',group:'Branding & Design',workStatus:'in_review',href:'/original/brand'},
    {key:'project_task:a',title:'Brand blocked',group:'Branding & Design',workStatus:'blocked',href:'/original/block'},
    {key:'project_task:d',title:'Finished',group:'Branding & Design',workStatus:'done',href:'/original/done'},
    {key:'project_task:m',title:'Calendar review',group:'Marketing',workStatus:'in_review',href:'/original/marketing'},
  ]
  const screen=await mount(t,()=>assert.fail('unexpected query'),{selectedServices:['branding'],rows:items})
  assert.equal(screen.href('Continue next task · Brand blocked'),'/original/block')
  assert.match(screen.text(),/Brand review/)
  assert.doesNotMatch(screen.text(),/Finished|Calendar review/)
})

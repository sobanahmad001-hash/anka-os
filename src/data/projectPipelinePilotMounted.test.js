import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {renderToStaticMarkup} from 'react-dom/server'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import * as pipeline from './projectWorkPipeline.js'
import * as brandAssetGroups from './brandAssetGroups.js'
import * as marketingWorkspace from './projectMarketingWorkspace.js'
import * as websiteNavigation from './websiteWorkspaceNavigation.js'
import * as websiteDashboard from './websiteDashboard.js'
import * as stages from './projectStagePlan.js'

const code=transformSync(readFileSync(new URL('../components/ProjectPipelinePilot.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]||{}
const nodes=node=>[node,...node.childNodes.flatMap(nodes)]
test('Marketing sidebar reopens the departmental Work board with its heading and active state',async t=>{
 const DepartmentBoard=({track})=>React.createElement('p',null,`Saved work for ${track}`)
 const ui=await mount(t,{DepartmentBoard})
 await ui.click('Marketing')
 assert.equal(ui.params().get('tab'),'marketing-work')
 assert.equal(props(ui.find('Marketing'))['aria-pressed'],true)
 assert.ok(nodes(ui.env.container).some(node=>node.tagName==='H2'&&node.textContent==='Marketing'))
 assert.match(ui.env.container.textContent,/Conversation fixture/)
 assert.match(ui.env.container.textContent,/Saved work for marketing/)
 await act(async()=>ui.render())
 assert.equal(props(ui.find('Marketing'))['aria-pressed'],true)
 await ui.click('View marketing brand guidelines')
 assert.match(ui.env.container.textContent,/Guidelines for marketing · Raahbaan Properties/)
})
async function mount(t,{canManage=false,deferred=false,extraRows=[],DepartmentBoard,query="tab=work&workView=pipeline"}={}){
 const env=mountedEnvironment(),keys=['window','document','IS_REACT_ACT_ENVIRONMENT','requestAnimationFrame','location'],previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]))
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:fn=>fn(),location:{pathname:'/sphere/workspace/projects/pilot'}})
 const module={exports:{}},calls=[]
 const modules={'./ProjectWorkHandoff.jsx':{__esModule:true,default:()=>null},'./ProjectBrandFoundationStart.jsx':{__esModule:true,default:()=>null},'./PageSeoDetails.jsx':{__esModule:true,default:({pageId})=>React.createElement('p',null,pageId)},'./WebsitePageDesign.jsx':{__esModule:true,default:({page,designOnly})=>React.createElement('p',null,designOnly&&page.title)},'./BrandGuidelines.jsx':{__esModule:true,default:()=>React.createElement('p',null,'Guide fixture')},'../data/websiteWorkspaceNavigation.js':websiteNavigation,'./WebsiteInventoryViews.jsx':{__esModule:true,default:()=>null},'../data/brandAssetGroups.js':brandAssetGroups,react:React,'react-router-dom':{Link:({children,to})=>React.createElement('a',{href:to},children)},'../lib/supabase.js':{supabase:{}},'../data/projectStagePlanRepository.js':{createProjectStagePlanRepository:()=>({})},'../data/projectStagePlan.js':stages,'../data/projectWorkPipeline.js':pipeline,'./PipelineEvidenceEditor.jsx':{default:()=>React.createElement('p',null,'Evidence editor')},'./WorkCardAssets.jsx':{__esModule:true,default:()=>null},'./BrandAssetPreview.jsx':{PipelineBrandPreviews:()=>null},'./projectPipelinePilot.css':{}}
 modules['./BrandApplicationGuidelines.jsx']={
  __esModule:true,
  default:({kind,project})=>React.createElement('p',null,`Guidelines for ${kind} · ${project.name}`),
 }
 modules['../data/projectMarketingWorkspace.js']=marketingWorkspace
 new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
 const workspace={project:{id:pipeline.pipelineProjectId,organization_id:'org',name:'Raahbaan Properties'},engagement:{id:'engagement'},engagementWorkItems:[{id:'home',description:'Next action: Monitor the live URL.'}]}
 const rows=[{key:'engagement_work_item:brand',title:'Brand foundation',workStatus:'done',evidencePhase:'branding.positioning',href:'/brand'},{key:'engagement_work_item:identity',title:'Visual identity guide',workStatus:'done',evidencePhase:'branding.identity',href:'/identity'},{key:'engagement_work_item:home',title:'Homepage',workStatus:'done',evidencePhase:'website.build',href:'/home'},...Array.from({length:8},(_,i)=>({key:'page:'+i,title:'Page '+i,group:'Website',href:'/page/'+i,manualSeoReview:{passed:true,date:'30 November 2026'}}))]
 rows.push(...extraRows)
 let params=new URLSearchParams(query),resolve
 const stageRepository={read:(scope,options)=>{calls.push({scope,options});return deferred?new Promise(r=>{resolve=r}):Promise.resolve({plan_version:2,can_manage:canManage})}}
 const root=createRoot(env.container)
 const render=()=>root.render(React.createElement(module.exports.default,{workspace,rows,DepartmentBoard,section:params.get('tab'),sectionContent:React.createElement('p',null,'Conversation fixture'),searchParams:params,setSearchParams:next=>{params=next;render()},stageRepository}))
 await act(async()=>render())
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const find=label=>nodes(env.container).find(node=>node.tagName==='BUTTON'&&node.textContent===label)
 const click=async label=>{const node=find(label);assert.ok(node,label);assert.ok(!props(node).disabled,label+' enabled');await act(async()=>props(node).onClick())}
 return {env,rows,calls,click,find,params:()=>params,render,resolve:value=>resolve(value)}
}
test('pilot reuses three Done cards, applies and retries only URL state, and reopens original mobile card',async t=>{
 const ui=await mount(t)
 assert.match(ui.env.container.textContent,/0\/8 passed/)
 await ui.click('Choose services to show');await ui.click('Review plan')
 assert.match(ui.env.container.textContent,/Brand foundation/);assert.match(ui.env.container.textContent,/Visual identity guide/)
 const original=JSON.stringify(ui.rows)
 await ui.click('Apply preview');await ui.click('Choose services to show');await ui.click('Review plan');await ui.click('Apply preview')
 assert.equal(JSON.stringify(ui.rows),original);assert.equal(ui.calls.length,1)
 await ui.click('HomepageDone')
 assert.equal(ui.params().get('pipelineCard'),'engagement_work_item:home')
 assert.match(ui.env.container.textContent,/Monitor the live URL/)
 await act(async()=>ui.render())
 assert.match(ui.env.container.textContent,/Approval and evidence/)
 await ui.click('Back to pipeline');assert.equal(ui.params().get('pipelineCard'),null);assert.match(ui.env.container.textContent,/0\/8 passed/)
})
test('read-only pilot never renders mutation controls and retains all records when filtering services',async t=>{
 const ui=await mount(t)
 assert.doesNotMatch(ui.env.container.textContent,/Evidence editor|Manage saved project scope/)
 await ui.click('Choose services to show')
 const checks=nodes(ui.env.container).filter(node=>node.tagName==='INPUT')
 await act(async()=>props(checks[0]).onChange({target:{checked:false}}))
 await ui.click('Review plan');assert.doesNotMatch(ui.env.container.textContent,/Brand foundation/)
 await ui.click('Apply preview');assert.equal(ui.rows.length,11);assert.equal(ui.params().get('pipelineServices'),'website,marketing')
})
test('preview review cannot proceed while saved access has not been checked',async t=>{
 const ui=await mount(t,{deferred:true})
 assert.equal(props(ui.find('Choose services to show')).disabled,true)
 await act(async()=>ui.resolve({can_manage:false,plan_version:2}))
 assert.equal(props(ui.find('Choose services to show')).disabled,false)
})

test('Branding opens general guidelines and shows the project-specific Website and Marketing guidelines',async t=>{
 const ui=await mount(t,{extraRows:[{key:'engagement_work_item:board',brandKind:'mood_board',deliverableId:'visual',group:'Branding & Design',title:'Approved board'}]})
 await ui.click('Branding & Design')
 assert.equal(ui.params().get('tab'),'branding-work')
 assert.equal(ui.params().get('channel'),null)
 assert.equal(ui.params().get('designBranch'),'guidelines')
 const menu=nodes(ui.env.container).find(node=>props(node).className==='brand-tree-links')
 assert.deepEqual(menu.childNodes.map(node=>node.textContent),['General brand guidelines','Website brand guidelines','Marketing brand guidelines'])
 assert.match(ui.env.container.textContent,/Guide fixture/)
 assert.doesNotMatch(ui.env.container.textContent,/Conversation fixture/)
 assert.equal(ui.find('Branding chat'),undefined)
 const destinations = new Set([ui.params().toString()])
 for (const kind of ['website','marketing']) {
  const label = kind === 'website' ? 'Website brand guidelines' : 'Marketing brand guidelines'
  await ui.click(label)
  destinations.add(ui.params().toString())
  assert.equal(props(ui.find(label))['aria-current'],'page')
  assert.match(ui.env.container.textContent,new RegExp('Guidelines for '+kind+' · Raahbaan Properties'))
  assert.doesNotMatch(ui.env.container.textContent,/Conversation fixture/)
 }
 assert.equal(destinations.size,3)
 await ui.click('General brand guidelines')
 assert.match(ui.env.container.textContent,/Guide fixture/)
})

test('Website opens Site structure and keeps only website records under Work', async t => {
 const ui = await mount(t)
 await ui.click('Website')
 assert.equal(ui.params().get('channel'),null)
 assert.equal(ui.params().get('tab'),'website-work')
 const labels=nodes(ui.env.container).filter(node=>node.tagName==='BUTTON').map(node=>node.textContent)
 const first=labels.indexOf('Site structure')
 assert.deepEqual(labels.slice(first,first+7),['Site structure','Keyword map','Web pages','Page design','On-page SEO','Technical SEO','WordPress & live verification'])
 await ui.click('Site structure');assert.equal(ui.params().get('websiteView'),'structure')
 await ui.click('View website brand guidelines')
 assert.match(ui.env.container.textContent,/Guidelines for website · Raahbaan Properties/)
 await ui.click('Website')
 await ui.click('Web pages');assert.equal(ui.params().get('websiteView'),'pages')
 assert.equal(ui.find('Connectors'),undefined)
 assert.equal(ui.find('Website chat'),undefined)
 assert.equal(ui.params().get('pipelineService'), 'website')
 assert.equal(ui.params().get('pipelineCard'), null)
 assert.equal(ui.params().get('page'), null)
 assert.equal(ui.calls.length, 1)
})

test('WordPress setup scopes staging linking to an active project administrator and keeps live drafts separate', () => {
 const source = readFileSync(new URL('../components/ProjectWordPressSetup.jsx', import.meta.url),'utf8')
 const transformed = transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 const module = {exports:{}}
 const imports = {
  react:React,
  'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children)},
  '../data/websiteStagingClient.js':{websiteStaging:{}},
  './WordPressConnectorDownload.jsx':{__esModule:true,default:()=>React.createElement('span',null,'Connector setup guide')},
  './WordPressOwnerPairing.jsx':{__esModule:true,default:({scope,mode})=>React.createElement('span',null,mode+' pairing for '+scope.projectId)},
  './WebsiteStagingConnectionLink.jsx':{__esModule:true,default:({scope})=>React.createElement('span',null,'staging picker for '+scope.projectId)}
 }
 new Function('require','module','exports','React',transformed)(name=>imports[name],module,module.exports,React)
 const props = {project:{id:'project-one',organization_id:'org',name:'Example'},actorId:'actor',organizationId:'org',engagementId:'engagement',membership:{role:'system_owner',status:'active'},initiallyOpen:true}
 const render = overrides => renderToStaticMarkup(React.createElement(module.exports.default,{...props,...overrides}))
 assert.match(render({}),/staging picker for project-one/)
 assert.match(render({}),/production pairing for project-one/)
 assert.doesNotMatch(render({organizationId:'another-org'}),/pairing for project-one/)
 assert.match(render({}),/Drafts on a live site/)
 assert.match(render({}),/projects\/project-one\?tab=project-chat&amp;channel=website/)
 assert.doesNotMatch(render({organizationId:'another-org'}),/staging picker/)
 assert.doesNotMatch(render({membership:{role:'system_owner',status:'inactive'}}),/staging picker/)
 assert.doesNotMatch(render({initiallyOpen:false}),/staging picker/)
})

test('Website hierarchy preserves saved categories, flat pages, and unknown parents', () => {
 const source=readFileSync(new URL('../components/WebsiteInventoryViews.jsx',import.meta.url),'utf8')
 const code=transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 const module={exports:{}}
 new Function('require','module','exports','React',code)(name=>name==='react'?React:name.includes('projectWorkPipeline')?pipeline:name.includes('websiteDashboard')?websiteDashboard:name.includes('WebsiteDesignCanvas')?{__esModule:true,default:()=>React.createElement('h2',null,'Website canvas')}:{},module,module.exports,React)
 for(const [view,title] of [['structure','Site structure'],['designs','Website canvas']]){
  const output=renderToStaticMarkup(React.createElement(module.exports.default,{view,workspace:{project:{id:'project',organization_id:'org'}}}))
  assert.ok(output.includes('<h2>'+title+'</h2>'))
 }
 const Diagram=module.exports.WebsiteStructureDiagram
 const pages=Array.from({length:8},(_,i)=>({kind:'page',key:String(i),label:'Page '+i,path:'/p'+i,parent:''}))
 const group={kind:'group',key:'services',label:'Services',parent:''}
 const render=(groups,items)=>renderToStaticMarkup(React.createElement(Diagram,{project:{name:'Sample'},groups,rows:[...groups,...items],onOpenPage() {}}))
 const flat=render([],pages)
 assert.match(flat,/0 categories · 8 top-level pages/)
 assert.equal((flat.match(/class="structure-page"/g)||[]).length,8)
 const grouped=render([group],pages.map((p,i)=>({...p,parent:i<2?'services':i===2?'missing':''})))
 assert.match(grouped,/1 category · 5 top-level pages/)
 assert.match(grouped,/<summary>2 children<\/summary>/)
 assert.match(grouped,/<h3>Unassigned<\/h3>/)
 assert.equal((grouped.match(/class="structure-page"/g)||[]).length,8)
})

test('Marketing opens its campaigns, calendar, saved creative records and results under Work',async t=>{
 const ui=await mount(t)
 const before=JSON.stringify(ui.rows)
 await ui.click('Marketing')
 for(const [label,view] of [['Campaigns','campaigns'],['Calendar','calendar'],['Results','results']]){
  await ui.click(label)
  assert.equal(ui.params().get('tab'),'marketing-work')
  assert.equal(ui.params().get('marketingView'),view)
  if(view==='calendar') {
   await ui.click('Social media')
   assert.equal(ui.params().get('calendarChannel'),'social')
   await ui.click('Primary calendar')
   assert.equal(ui.params().get('calendarChannel'),'all')
  }
 }
 await ui.click('Marketing creatives')
 assert.equal(ui.params().get('channel'),null)
 assert.equal(ui.params().get('designBranch'),'marketing')
 assert.equal(ui.params().get('pipelineService'),'marketing')
 assert.equal(props(ui.find('Marketing'))['aria-pressed'],true)
 assert.equal(JSON.stringify(ui.rows),before)
 await ui.click('Branding & Design')
 assert.equal(ui.params().get('designBranch'),'guidelines')
})

test('legacy creative links reopen with the original selection under Marketing and can switch to Website design',async t=>{
 const ui=await mount(t,{query:'tab=branding-work&workView=pipeline&pipelineService=branding&designBranch=marketing&creativeSource=composition:source-one&creativeService=service-one'})
 const before=JSON.stringify(ui.rows)
 assert.equal(props(ui.find('Marketing'))['aria-pressed'],true)
 assert.equal(ui.params().get('creativeSource'),'composition:source-one')
 assert.equal(ui.params().get('creativeService'),'service-one')
 await ui.click('Website')
 assert.equal(ui.params().get('designBranch'),null)
 assert.equal(ui.params().get('channel'),null)
 await ui.click('Page design')
 assert.equal(ui.params().get('websiteView'),'design-queue')
 await ui.click('Open website designs')
 assert.equal(ui.params().get('websiteView'),'designs')
 assert.equal(ui.params().get('pipelineService'),'website')
 assert.equal(props(ui.find('Page design'))['aria-current'],'page')
 await ui.click('Marketing');await ui.click('Marketing creatives')
 assert.equal(ui.params().get('channel'),null)
 assert.equal(ui.params().get('designBranch'),'marketing')
 assert.equal(JSON.stringify(ui.rows),before)
 assert.equal(ui.params().get('creativeSource'),null)
 assert.equal(ui.params().get('creativeService'),null)
})

test('legacy editor links open the same page design and return to the Website canvas',async t=>{
 const page={id:'original-page',title:'Saved design fixture'}
 const ui=await mount(t,{query:'tab=work&workView=pipeline&websiteView=designs&pipelineService=branding&pipelineCard=page:original-page',extraRows:[{key:'page:'+page.id,title:'Original page',group:'Website',page}]})
 assert.match(ui.env.container.textContent,/Saved design fixture/)
 assert.ok(ui.env.container.textContent.includes('Website / Page design'))
 assert.equal(props(ui.find('Website'))['aria-pressed'],true)
 assert.ok(ui.find('Page design'))
 await ui.click('Back to page designs')
 assert.equal(ui.params().get('pipelineCard'),null)
 assert.equal(ui.params().get('pipelineService'),'website')
 assert.equal(ui.params().get('websiteView'),'designs')
})
test('page-card design returns to the same Website page and originating area',async t=>{
 const page={id:'direct-page',title:'Direct design fixture'}
 const ui=await mount(t,{query:'tab=work&workView=pipeline&websiteView=designs&pipelineCard=page:direct-page&returnWebsitePage=direct-page&returnPageArea=technical',extraRows:[{key:'page:'+page.id,title:page.title,group:'Website',page}]})
 assert.match(ui.env.container.textContent,/Direct design fixture/)
 await ui.click('Back to page card')
 assert.equal(ui.params().get('pipelineCard'),'page:direct-page')
 assert.equal(ui.params().get('websiteView'),'pages')
 assert.equal(ui.params().get('pageArea'),'technical')
 assert.equal(ui.params().get('returnWebsitePage'),null)
})

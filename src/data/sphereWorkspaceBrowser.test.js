import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'

// Compile the application styles and actual Work views. Only synthetic, local
// records are available to the browser. Never use the developer's profile.
const chrome = [process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/lib/chromium/chromium'].find(path=>path&&existsSync(path))
const fixture = `
export const supabase={rpc:async(name,args)=>{
  if(name!=='sphere_manager_flow'||args.p_project!=='a'||args.p_action!=='read')throw Error('unexpected request')
  return {data:{project:'a',name:'Assigned',revision:0,draft:{},active:{},decisions:{},services:[],cards:[],history:[],
    catalog:{type:'internal',plans:[],pages:[],writers:[],reviewers:[],services:[]}}}
}}
export const useAuth=()=>({user:{id:'fixture'}})
export const useExecutionNavigation=()=>[true]
const org={activeMembership:{organizationId:'org',role:'system_owner'},activeOrganizationId:'org',scopeRevision:1,handleOrganizationAccessError:()=>{}}
export const useOrganization=()=>org
export const TASK_TRANSITIONS={}
export const PlanPreview=()=>null
const rows=[
  {title:'Review the homepage',status:'in_review',group:'Website',key:'engagement_work_item:1',owner:'Alex',ownerId:'A'},
  {title:'Monthly campaign',status:'blocked',group:'Marketing',key:'project_task:1',owner:'Noor',ownerId:'B'},
  {title:'Services page',group:'Website',key:'page:2',status:'draft',nextAction:'Verify the form connection'}
]
export const readSharedWork=async()=>rows.map(row=>({...row,href:'/record'}))
export const delivery={getMyWork:async()=>({tasks:rows.slice(0,2).map((r,i)=>({...r,due_date:'2026-12-17',id:'task'+i,projects:{name:i?'Campaign':'Site'}})),requests:[],deliverables:[],workItems:[],reviewVersions:[],releaseVersions:[]})}
export default ()=>null
`
const entry = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter,useSearchParams} from 'react-router-dom'
import './index.css'
import './components/workspaceShell.css'
import './components/projectPipelinePilot.css'
import './components/osDeliveryPresentation.css'
import Sidebar from './components/Sidebar.jsx'
import SharedProjectWork from './components/SharedProjectWork.jsx'
import MyWork from './apps/MyWork.jsx'
import DesignerWorkspace from './components/DesignerWorkspace.jsx'
import GuidedWorkspace from './components/GuidedWorkspace.jsx'
import ManagerSetup from './components/ManagerSetup.jsx'
import './apps/teamWorkspace.css'
import './components/teamWorkshop.css'
const managed={id:'a',name:'Assigned',status:'active',manager_bound:true,type:'internal'}
const initial={projects:[managed],readiness:{account:true,grant:true,bound_projects:1,eligible_staff:[]},setup:{revision:0,draft:{}},
  project_directory:[managed,{id:'b',name:'Other project',type:'retainer',status:'planning',manager_bound:true},
  {id:'c',name:'Past project',archived:true,type:'project',status:'complete'}]}
const workspace={project:{id:'P',name:'Test project',organization_id:'org'},services:[],teamMembers:[]}
function Work(){
  const [params,set]=useSearchParams()
  return <SharedProjectWork workspace={workspace} searchParams={params} setSearchParams={set} onOpenService={()=>{}}/>
}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/sphere/workspace/projects/P?tab=work&workView=list&month=2026-12']}>
  <div className="anka-shell flex" data-sphere="v21"><Sidebar/><main className="anka-workspace min-w-0 flex-1 overflow-auto">
    <div className="workspace-page"><Work/></div><MyWork initialTab="calendar" title="Calendar"/>
    <section className="team-workspace"><ManagerSetup initial={initial} command={()=>{throw Error('unexpected write')}}/></section>
  </main></div>
</MemoryRouter>)
const wait=()=>new Promise(resolve=>setTimeout(resolve,50))
async function check(){
  const count=q=>document.querySelectorAll(q).length
  for(let i=0;i<60&&(!count('.s21-entry')||!count('.s21-schedule article'));i++) await wait()
  if(count('.s21-entry')!==3||count('.s21-schedule article')!==2)throw Error('missing work or calendar records')
  for(const node of document.querySelectorAll('main,.workspace-page,.s21-entry,.s21-row,.s21-strip,.s21-filters,.ms-setup,.ms-project')){
    if(node.scrollWidth>node.clientWidth+1)throw Error('overflow '+node.className+' '+node.scrollWidth+'/'+node.clientWidth)
  }
  const directory=document.querySelector('.ms-directory-tools select')
  if(count('.ms-project')!==3||count('.ms-project button')!==1||!document.querySelector('.ms-project button').textContent.includes('Plan work'))throw Error('assigned controls')
  document.querySelector('.ms-project button').click()
  for(let i=0;i<30&&!count('.mf-body');i++)await wait()
  if(!count('.mf-body')||!document.querySelector('.mf').textContent.includes('Project goal'))throw Error('manager setup missing')
  for(const node of document.querySelectorAll('.ms-project,.mf,.mf-body,.sp-body,.mf-head')){
    if(node.scrollWidth>node.clientWidth+1)throw Error('setup overflow '+node.className+' '+node.scrollWidth+'/'+node.clientWidth)
  }
  document.querySelector('.ms-project button').click()
  await wait()
  const background=q=>getComputedStyle(document.querySelector(q)).backgroundColor
  if(document.documentElement.dataset.theme==='dark'){
    for(const q of ['.team-workspace','.anka-shell'])if(background(q)!=='rgb(34, 34, 34)')throw Error('dark canvas '+q)
    if(background('.ms-setup')!=='rgb(24, 24, 24)'||background('.ms-main')!=='rgb(16, 111, 98)')throw Error('Sales dark surfaces')
  }else if(background('.team-workspace')!=='rgb(244, 247, 244)')throw Error('light palette')
  for(const [value,name,buttons] of [['readonly','Other project',0],['assigned','Assigned',1],['archived','Past project',0]]){
    directory.value=value
    directory.dispatchEvent(new Event('change',{bubbles:true}))
    await wait()
    if(count('.ms-project')!==1||!document.querySelector('.ms-project h3').textContent.includes(name)||count('.ms-project button')!==buttons)throw Error('directory scope '+value)
  }
  const select=document.querySelector('.s21-filters select')
  select.value='Website'
  select.dispatchEvent(new Event('change',{bubbles:true}))
  for(let i=0;i<40&&count('.s21-entry')!==2;i++)await wait()
  if(count('.s21-entry')!==2)throw Error('service filter')
  if(!document.querySelector('a[href*="cardKind=engagement_work_item&cardId=1"]'))throw Error('Workshop target')
  Array.from(document.querySelectorAll('[aria-label="My work views"] button')).find(b=>b.textContent==="Needs attention").click()
  await wait()
  if(!count('[aria-label="Recovery"] article'))throw Error('recovery')
  // The main app normally locks the viewport. Entering a Workshop must
  // release that lock for the window-based editor and leave other shells alone.
  const team=document.querySelector('.team-workspace')
  document.body.classList.add('overflow-hidden')
  team.dataset.workshopTheme='light'
  if(getComputedStyle(document.body).overflowY!=='auto')throw Error('Workshop cannot scroll')
  if(innerWidth<1050){
    const list=document.createElement('div')
    list.className='tw-chat-list'
    list.innerHTML='<section><input type="search"><button class="tw-pick"><strong>Check a very long assignment name for desktop and mobile layouts</strong></button></section>'
    team.appendChild(list)
    const picker=list.firstElementChild
    if(picker.scrollWidth>picker.clientWidth+1 || picker.lastChild.offsetTop<picker.firstChild.offsetTop+picker.firstChild.offsetHeight ||
       picker.lastChild.firstChild.scrollWidth>picker.lastChild.firstChild.clientWidth+1)throw Error('Mobile assignment clipped')
  }
  const host=document.createElement('div')
  team.appendChild(host)
  const guide=createRoot(host)
  guide.render(<GuidedWorkspace id="a">{({review})=><button id="request" onClick={()=>review({panel:'goal'})}>Review goal</button>}</GuidedWorkspace>)
  for(let i=0;i<30&&!count('.gw-list');i++)await wait()
  if(!count('.gw-list')||!host.textContent.includes('Project goal'))throw Error('Missing guided pipeline')
  document.querySelector('#request').click()
  // The panel and review form commit separately, particularly on mobile WebKit.
  for(let i=0;i<30&&(!host.querySelector('.mf-body')||!host.querySelector('.gw-visible'));i++)await wait()
  if(!host.querySelector('.mf-body')||!host.querySelector('.gw-visible'))throw Error('Chat did not open review')
  for(const node of host.querySelectorAll('.gw-grid,.gw-panel,.mf-body')){
    if(node.scrollWidth>node.clientWidth+1)throw Error('Pipeline overflow '+node.className)
  }
  const designerProject={project_id:'a',project_name:'Site',intake:'active',designs:[],design_progress:{revision:5,website:true,approved:3}}
  const page={design:true,key:'design/a/project_task/x',project:designerProject,kind:'page',card:{title:'Design · Long homepage title for a responsive layout',id:'x'},dependency:{title:'Review M4',owner:'Manager'}}
  const social={design:true,key:'design/a/project_task/y',project:designerProject,kind:'engagement_work_item',card:{title:'Social post',id:'y'},actionable:true}
  let opened
  guide.render(<DesignerWorkspace designProject={designerProject} designRows={[page,social]} activeDesign={page} openDesign={(r,x)=>{opened=[r.key,x.area]}}>
    {api=><button id="design-query" onClick={()=>api.review(api.interpret("What's next?"))}>Ask about progress</button>}
  </DesignerWorkspace>)
  await wait()
  host.querySelector('#design-query').click()
  await wait()
  if(!host.querySelector('.gw-visible')||!host.textContent.includes('Waiting for Manager')||!host.textContent.includes('M4 · Search strategy'))throw Error('Design gate unavailable')
  for(const node of host.querySelectorAll('.gw-grid,.gw-panel,.gw-item,.gw-list')){
    if(node.scrollWidth>node.clientWidth+1)throw Error('Design guide overflow '+node.className)
  }
  const available=[...host.querySelectorAll('button')].find(b=>b.textContent.includes('Ready now'))
  available.click()
  if(opened?.[0]!==social.key||opened[1]!=='Brief')throw Error('Wrong design handoff')
  const second={...designerProject,project_id:'b',project_name:'Other brand',design_progress:{approved:2,website:false}}
  guide.render(<DesignerWorkspace key="b" designProject={second} designRows={[page,social]}>Chat</DesignerWorkspace>)
  await wait()
  if(host.textContent.includes('Social post')||host.textContent.includes('homepage title')||!host.textContent.includes('No design assignments'))throw Error('Stale project guide')
  guide.unmount()
  delete team.dataset.workshopTheme
  if(getComputedStyle(document.body).overflowY!=='hidden')throw Error('Host scroll lock lost')
  document.body.removeAttribute('class')
  document.body.dataset.result='passed'
}
check().catch(e=>document.body.dataset.result=e.message)
`

test('Sphere Work, Calendar and recovery at desktop and mobile widths', {skip:!chrome && 'Chrome unavailable'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sphere-display-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const input=resolve('src/sphere-browser-fixture.jsx')
  const mock=resolve('src/sphere-data-fixture.js')
  const result=await build({logLevel:'error',build:{cssCodeSplit:false,write:false,rollupOptions:{input,output:{format:'iife',inlineDynamicImports:true}}},plugins:[{
    name:'sphere-browser-fixture',enforce:'pre',
    resolveId(id){
      if(id===input)return input
      if(/\/(?:supabase|ProjectSharedAiAction|executionNavigation|AuthContext|OrganizationContext|delivery|deliveryRepository|ProjectAssignment|DepartmentCards|WorkCardAssets|WorkspaceDialog|sharedProjectWork|ProjectPipelinePilot|ProjectIdentity|ServicePlanner)(?:\.jsx?)?$/.test(id))return mock
    },
    load(id){if(id===input)return entry;if(id===mock)return fixture},
  }]})
  const js=result.output.find(x=>x.type==='chunk').code
  const css=result.output.filter(x=>x.fileName.endsWith('.css')).map(x=>x.source).join('\n')
  assert.match(css,/\.s21-entry/)
  const file=join(dir,'test.html')
  for(const width of [1366,390,320,768]){
    writeFileSync(file,'<!doctype html><html data-theme="'+(width===390?'dark':'light')+'"><meta charset="utf-8"><style>'+css+'</style><body><div id="root"></div><script>'+js+'</script></body></html>')
    // Isolate Chrome's profile locks between widths. Retry only a process timeout,
    // never a failed render, a missing control or an overflow assertion.
    const render=attempt=>execFileSync(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+join(dir,'profile-'+width+'-'+attempt),'--window-size='+width+',860','--virtual-time-budget=5000','--dump-dom',pathToFileURL(file).href],{encoding:'utf8',maxBuffer:4000000,timeout:30000,stdio:['ignore','pipe','pipe']})
    let html
    try{html=render(1)}catch(e){
      if(e.code!=='ETIMEDOUT')throw e
      t.diagnostic('Retrying timed-out Chrome process at '+width+'px in a new profile')
      html=render(2)
    }
    assert.equal(html.match(/<body data-result="([^"]+)"/)?.[1],'passed','Sphere browser at '+width+'px '+html.match(/<body[^>]*>/)?.[0])
  }
})

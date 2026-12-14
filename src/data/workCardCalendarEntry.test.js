import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as activities from './marketingActivities.js'
import * as source from './projectSpreadsheetSource.js'
import * as brandGuidelineContext from './brandGuidelineContext.js'
import * as workspaceData from './projectMarketingWorkspace.js'
const props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
test('calendar spreadsheet without IDs keeps duplicate protection, Excel dates and formula review',async()=>{
 const sheet={rows:[{cells:['Topic','Date']},{row:2,cells:['Winter','46023']}]}
 const mapping=activities.mapActivityColumns(sheet.rows[0].cells).mapping
 const read=()=>activities.calendarSheetRows(sheet,mapping,{channel:'content'},Date.UTC(1899,11,30))
 const [row]=await read()
 assert.equal(row.publish_date,'2026-01-01')
 assert.equal(activities.previewActivities(await read(),[row])[0].status,'Unchanged')
 sheet.formulas=[{row:2}]
 assert.equal(activities.previewActivities(await read())[0].status,'Needs clarification')
})
test('manual calendar save and reviewed CSV produce only intended Work entries',async t=>{
 const env=mountedEnvironment(),previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT,sessionStorage:globalThis.sessionStorage}
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}})
 const module={exports:{}},code=transformSync(readFileSync(new URL('../components/MarketingActivityEditor.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 new Function('require','module','exports','React',code)(n=>n==='react'?React:n.includes('marketingActivities')?activities:n.includes('SpreadsheetSource')?source:n.includes('brandGuidelineContext')?brandGuidelineContext:{},module,module.exports,React)
 const root=createRoot(env.container),saved=[]
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const mount=mode=>act(async()=>root.render(React.createElement(module.exports.default,{key:mode,initialMode:mode,scope:{organizationId:'o',projectId:'p',engagementId:'e'},actorId:'u',state:{activities:[],campaigns:[]},repository:{save:async(id,rows)=>saved.push(rows)},onSaved:()=>{}})))
 const button=s=>elements(env.container,'button').find(n=>n.textContent===s),click=n=>act(async()=>props(n).onClick())
 const field=key=>elements(env.container,'input').find(n=>props(n)['aria-label']===key)
 await mount('manual')
 const reference=elements(env.container,'a').find(n=>n.textContent.startsWith('Marketing brand guidelines'))
 assert.equal(props(reference).target,'_blank')
 const guidance=new URL(props(reference).href,'https://anka.example')
 assert.equal(guidance.pathname,'/sphere/workspace/projects/p')
 assert.equal(guidance.searchParams.get('designBranch'),'marketing-guidelines')
 assert.equal(guidance.searchParams.has('fromActivity'),false)
 await act(async()=>props(field('Title')).onChange({target:{value:'Blog'}}))
 await act(async()=>props(field('Publish / send date')).onChange({target:{value:'2026-12-18'}}))
 await click(button('Save entry'))
 assert.equal(saved[0][0].title,'Blog')
 await mount('upload')
 const file={name:'plan.csv',size:60,arrayBuffer:async()=>new TextEncoder().encode('Title,Date\nOne,2026-12-21\nTwo,2026-12-22').buffer}
 await act(async()=>props(elements(env.container,'input')[0]).onChange({target:{files:[file]}}))
 await click(button('Preview entries'))
 assert.equal(saved.length,1)
 await click(button('Confirm reviewed batch'))
 assert.deepEqual(saved[1].map(r=>r.title),['One','Two'])
})

test('delivery bookmarks distinguish planning Work and authored calendar records before opening delivery',async t=>{
 const env=mountedEnvironment(),previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
 const root=createRoot(env.container)
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
 const source=readFileSync(new URL('../components/ProjectMarketingCalendars.jsx',import.meta.url),'utf8')
 const code=transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 const module={exports:{}}, opened=[],edited=[]
 const projectRows=[
  {record_kind:'engagement_work_item',record_id:'same',title:'Marketing strategy',publish_date:'2026-12-20',channel:'',metadata_version:0},
  {record_kind:'project_task',record_id:'same',title:'December newsletter',channel:'email',metadata_version:1},
 ]
 const state={activities:projectRows,campaigns:[],can_write:true}
 const deps={
  react:React,'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children)},
  '../data/marketingActivities.js':activities,'../data/projectMarketingWorkspace.js':workspaceData,
  '../data/marketingActivityRepository.js':{createMarketingActivityRepository:()=>({load:async()=>state})},
  '../lib/supabase.js':{supabase:{rpc:async name=>{assert.equal(name,'marketing_destination_summary');return {data:[]}}}},
  './MarketingCalendar.jsx':()=>null,'./MarketingDestinationPanel.jsx':p=>{opened.push([p.recordKind,p.recordId]);return null},
  './MarketingActivityEditor.jsx':p=>{edited.push(p.initial);return null},
 }
 new Function('require','module','exports','React',code)(n=>deps[n]||{},module,module.exports,React)
 const engagement={organization_id:'org',project_id:'project',id:'engagement'},repository={load:async()=>({entries:[]})}
 const render=async kind=>act(async()=>root.render(React.createElement(module.exports.default,{organizationId:'org',actorId:'me',engagement,repository,view:'calendar',deliveryKind:kind,deliveryCard:'same'})))
 await render('engagement_work_item')
 assert.match(env.container.textContent,/Its Work due date is 2026-12-20/)
 assert.equal(elements(env.container,'a').find(n=>n.textContent==='Open original Work card').getAttribute('href'),'/sphere/workspace/items/engagement_work_item/same')
 assert.deepEqual(opened,[])
 assert.deepEqual(edited,[])
 const setup=elements(env.container,'button').find(n=>n.textContent==='Set up calendar entry')
 await act(async()=>props(setup).onClick())
 assert.equal(edited.at(-1).record_id,'same')
 assert.equal(edited.at(-1).record_kind,'engagement_work_item')
 await render('project_task')
 assert.deepEqual(opened.at(-1),['project_task','same'])
})

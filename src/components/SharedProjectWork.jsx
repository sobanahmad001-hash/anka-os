import ProjectAssignment from './ProjectAssignment.jsx'
import { projectWorkTab, assignmentSource } from '../config/sphereWork.js'
import DepartmentCards from './DepartmentCards.jsx'; import ProjectPipelinePilot from './ProjectPipelinePilot.jsx'
import WorkCardAssets from './WorkCardAssets.jsx'
import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {readSharedWork} from '../data/sharedProjectWork.js'

export default function SharedProjectWork({workspace,searchParams,setSearchParams,onOpenService,onRefresh,allowLeaving,section="work",children}){
 const views=['pipeline','board','list','calendar']
 const requested=projectWorkTab(searchParams.get('tab'))!==searchParams.get('tab') ? 'list' : searchParams.get('workView')
 const view=views.includes(requested)?requested:views[0]
 const pipeline=section!=='work'||view==='pipeline'
 const [revision,refresh]=useState(0)
 const scopeKey=[workspace.project.organization_id,workspace.project.id,workspace.engagement?.id].join(':')
 const [snapshot,setSnapshot]=useState(null)
 const rows=snapshot?.scopeKey===scopeKey?snapshot.rows:null
 const error=snapshot?.scopeKey===scopeKey?snapshot.error:''
 useEffect(()=>{
   const controller=new AbortController()
   setSnapshot(null)
   readSharedWork(workspace,controller.signal,{includePageAssets:true,includePipelineEvidence:pipeline}).then(items=>{if(!controller.signal.aborted)setSnapshot({scopeKey,rows:items,error:''})})
     .catch(e=>{if(!controller.signal.aborted)setSnapshot({scopeKey,rows:null,error:e.message})})
   return ()=>controller.abort()
 },[workspace,scopeKey,pipeline,revision,section])
 const group=searchParams.get('serviceGroup')||''
 const month=searchParams.get('workMonth')||new Date().toISOString().slice(0,7)
 function change(key,value){const next=new URLSearchParams(searchParams);if(section==='work')next.set('tab','work');next.set(key,value);if(key!=='workOffset')next.delete('workOffset');setSearchParams(next,{replace:true})}
 const matching=(rows||[]).filter(c=>(!group||c.group===group)&&(view!=='calendar'||c.day?.startsWith(month+'-')))
 const offset=Math.max(0,Number(searchParams.get('workOffset'))||0)
 const cards=matching.slice(offset,offset+30)
 const [editing,setEditing]=useState('')
 const entry=c=>{
   const assignment=assignmentSource(workspace,c.key)
   const editorKey=assignment && scopeKey+':'+c.key+':'+assignment.source.row_version
   return <li className="workspace-card min-w-0 p-3 [overflow-wrap:anywhere]" key={c.key}><Link className="font-semibold underline" to={c.href}>{c.title}</Link><p>{c.group} · {c.status} · {c.owner||'Unassigned'} · {c.day||'No date'}</p>
     {assignment && <div>
       <button type="button" className="workspace-button" aria-expanded={editing===editorKey}
         onClick={()=>setEditing(editing===editorKey?'':editorKey)}>{editing===editorKey?'Close assignment':'Assignment & deadline'}</button>
       {editing===editorKey && <ProjectAssignment key={editorKey} workspace={workspace} assignment={assignment} onRefresh={onRefresh}/>}
     </div>}
     <details><summary>Assets and actions</summary><WorkCardAssets project={workspace.project} cardKey={c.key}/></details></li>
 }
 const buckets=new Map()
 for(const c of cards){
   const key=view==='calendar'?c.day:c.status
   if(view==='calendar'&&(!key||!key.startsWith(month+'-')))continue
   if(!buckets.has(key))buckets.set(key,[])
   buckets.get(key).push(c)
 }
 const navigation=<nav aria-label="Work views">{views.map(v=><button key={v} className="workspace-button capitalize" aria-pressed={view===v} onClick={()=>change('workView',v)}>{v}</button>)}</nav>
 if(pipeline)return <section aria-label="Shared project work" className="space-y-4">{section==='work'&&navigation}{<ProjectPipelinePilot DepartmentBoard={DepartmentCards} key={workspace.project.organization_id+':'+workspace.project.id} workspace={workspace} section={section} sectionContent={children} onSection={onOpenService} allowLeaving={allowLeaving} rows={rows} error={error} searchParams={searchParams} setSearchParams={setSearchParams} onRefresh={()=>refresh(n=>n+1)} onOpenSetup={()=>onOpenService('services')}/>}</section>
 return <section aria-label="Shared project work" className="space-y-4">{navigation}
 <details><summary>Manage service cards</summary>{[['branding-work','Branding & Design'],['website-work','Website'],['marketing-work','Marketing']].map(([id,name])=><button type="button" className="workspace-button" key={id} onClick={()=>onOpenService(id)}>{name}</button>)}</details>
 <label>Service <select value={group} onChange={e=>change('serviceGroup',e.target.value)}><option value="">All services</option>{[...new Set((rows||[]).map(c=>c.group))].sort().map(g=><option key={g}>{g}</option>)}</select></label>
 {view==='calendar'&&<label>Month <input type="month" value={month} onChange={e=>change('workMonth',e.target.value)}/></label>}
 {error?<p role="alert">{error}</p>:!rows?<p role="status">Loading Work…</p>:view==='list'?<ul className="space-y-2">{cards.map(entry)}</ul>:
 <div className={view==='calendar'?'space-y-3':'grid gap-3 md:grid-cols-3'}>{[...buckets].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([key,items])=><section className="min-w-0" key={key}><h3>{key}</h3><ul>{items.map(entry)}</ul></section>)}</div>}
 {rows&&!error&&<div className="flex flex-wrap gap-3"><p>{matching.length ? offset+1 : 0}–{Math.min(offset+30,matching.length)} of {matching.length} matching Work · {rows.length} project Work records</p><button className="workspace-button" disabled={!offset} onClick={()=>change('workOffset',String(Math.max(0,offset-30)))}>Previous Work</button><button className="workspace-button" disabled={offset+30>=matching.length} onClick={()=>change('workOffset',String(offset+30))}>Next Work</button></div>}
 {rows&&!error&&(view==='calendar'?!buckets.size:!cards.length)&&<p>{view === 'calendar' ? 'No work scheduled for this month.' : 'No matching Work.'}</p>}
 {rows && !error && view === 'calendar' && <section aria-label="Calendar coverage">
   <p>{rows.filter(c => (!group || c.group === group) && !c.day).length} unscheduled · {rows.filter(c => (!group || c.group === group) && c.day && !c.day.startsWith(month+'-')).length} outside this month</p>
   <button type="button" className="workspace-button" onClick={() => change('workView','list')}>View work across all dates</button>
 </section>}</section>
}

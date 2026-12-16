import SphereProduction from './SphereProduction.jsx'
import ProjectAssignment from './ProjectAssignment.jsx'
import { projectWorkTab, assignmentSource, workOwner, workshopTarget } from '../config/sphereWork.js'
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
 const owner=searchParams.get('workOwner')||''
 const state=searchParams.get('workState')||''
 const ownerLabel=c=>c.key.startsWith('page:')?'Page inventory':c.owner||(c.ownerId?'Assigned member':'Unassigned')
 const owners=new Map((rows||[]).map(c=>[workOwner(c),ownerLabel(c)]))
 const states=[...new Set((rows||[]).map(c=>c.status).filter(Boolean))].sort()
 const services=[...new Set((rows||[]).map(c=>c.group).filter(Boolean))].sort()
 const filtered=(rows||[]).filter(c=>(!group||c.group===group)&&(!owner||workOwner(c)===owner)&&(!state||c.status===state))
 const matching=filtered.filter(c=>view!=='calendar'||c.day?.startsWith(month+'-'))
 const offset=Math.min(Math.max(0,Math.floor((Number(searchParams.get('workOffset'))||0)/30)*30),Math.max(0,Math.floor((matching.length-1)/30)*30))
 const cards=matching.slice(offset,offset+30)
 const [editing,setEditing]=useState('')
 const pages=(rows||[]).filter(c=>c.key.startsWith('page:')).length
 const entry=c=>{
   const assignment=assignmentSource(workspace,c.key)
   const editorKey=assignment && scopeKey+':'+c.key+':'+assignment.source.row_version
   const target=workshopTarget(workspace.project.id,c.key)
   const attention=['blocked','changes_required','changes_requested','revision_requested','rejected','on_hold'].includes(c.status)
   const next=c.nextAction||(attention?'Check feedback and blockers':c.key.startsWith('page:')?'Open page details':c.day?'Due '+c.day:'No deadline')
   return <li className="s21-entry" key={c.key}>
     <div className="s21-row">
       <div><Link className="font-semibold hover:underline" to={c.href}>{c.title}</Link><small>{c.group}{c.nextAction&&c.day?' · '+c.day:''}</small></div>
       <p>{next}{attention&&c.day?' · '+c.day:''}</p>
       <span className="s21-tag" data-attention={attention}>{c.status?.replaceAll('_',' ')}</span>
       <span>{ownerLabel(c)}</span>
       <Link className="s21-action" to={c.href}>{c.key.startsWith('page:')?'Open page':'Open work'}</Link>
     </div>
     <div className="s21-actions">
       {assignment && <button type="button" aria-expanded={editing===editorKey}
         onClick={()=>setEditing(editing===editorKey?'':editorKey)}>{editing===editorKey?'Close assignment':'Assignment & deadline'}</button>}
       {target&&<Link to={target}>Open in Workshop</Link>}
     </div>
     {assignment && editing===editorKey && <ProjectAssignment key={editorKey} workspace={workspace} assignment={assignment} onRefresh={onRefresh}/>}
     <details><summary>Assets and actions</summary><WorkCardAssets project={workspace.project} cardKey={c.key}/></details>
   </li>
 }
 const buckets=new Map()
 for(const c of cards){
   const key=view==='calendar'?c.day:c.status
   if(view==='calendar'&&(!key||!key.startsWith(month+'-')))continue
   if(!buckets.has(key))buckets.set(key,[])
   buckets.get(key).push(c)
 }
 const navigation=<nav className="s21-tabs" aria-label="Work views">{views.map(v=><button key={v} className="workspace-button capitalize" aria-pressed={view===v} onClick={()=>change('workView',v)}>{v}</button>)}</nav>
 if(pipeline)return <section aria-label="Shared project work" className="space-y-4">{section==='work'&&navigation}{section==='work'&&<SphereProduction key={scopeKey} id={workspace.project.id} refresh={()=>refresh(n=>n+1)}/>}{<ProjectPipelinePilot DepartmentBoard={DepartmentCards} key={workspace.project.organization_id+':'+workspace.project.id} workspace={workspace} section={section} sectionContent={children} onSection={onOpenService} allowLeaving={allowLeaving} rows={rows} error={error} searchParams={searchParams} setSearchParams={setSearchParams} onRefresh={()=>refresh(n=>n+1)} onOpenSetup={()=>onOpenService('services')}/>}</section>
 return <section aria-label="Shared project work" className="space-y-4">{navigation}
 <details><summary>Manage service cards</summary>{[['branding-work','Branding & Design'],['website-work','Website'],['marketing-work','Marketing']].map(([id,name])=><button type="button" className="workspace-button" key={id} onClick={()=>onOpenService(id)}>{name}</button>)}</details>
 <div className="s21-strip">
   <div><h2>Work across services</h2>{rows&&<p>{rows.length-pages} work records · {pages} inventory pages</p>}</div>
   <div className="s21-filters">
     <label>Service <select value={group} onChange={e=>change('serviceGroup',e.target.value)}><option value="">All services</option>{group&&!services.includes(group)&&<option value={group}>Unavailable service</option>}{services.map(g=><option key={g}>{g}</option>)}</select></label>
     <label>State <select value={state} onChange={e=>change('workState',e.target.value)}><option value="">All states</option>{state&&!states.includes(state)&&<option value={state}>Unavailable state</option>}{states.map(g=><option key={g} value={g}>{g.replaceAll('_',' ')}</option>)}</select></label>
     <label>Lead <select value={owner} onChange={e=>change('workOwner',e.target.value)}><option value="">Everyone</option>{owner&&!owners.has(owner)&&<option value={owner}>Unavailable lead</option>}{[...owners].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
     {view==='calendar'&&<label>Month <input type="month" value={month} onChange={e=>change('workMonth',e.target.value)}/></label>}
     {(group||state||owner)&&<button className="workspace-button" onClick={()=>{
       const next=new URLSearchParams(searchParams)
       for(const key of ['workOffset','serviceGroup','workState','workOwner'])next.delete(key)
       setSearchParams(next,{replace:true})
     }}>Clear filters</button>}
   </div>
 </div>
 {error?<p role="alert">{error} <button className="workspace-button" onClick={()=>refresh(n=>n+1)}>Retry loading work</button></p>:!rows?<p role="status">Loading Work…</p>:view==='list'?<div className="s21-table">
   <div className="s21-row s21-head" aria-hidden="true"><span>Work & service</span><span>Next action</span><span>State</span><span>Lead</span><span/></div>
   <ul>{cards.map(entry)}</ul>
 </div>:
 <div className={view==='calendar'?'space-y-3':'grid gap-3 md:grid-cols-3'}>{[...buckets].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([key,items])=><section className="min-w-0" key={key}><h3>{key}</h3><ul>{items.map(entry)}</ul></section>)}</div>}
 {rows&&!error&&<div className="flex flex-wrap gap-3"><p>{matching.length ? offset+1 : 0}–{Math.min(offset+30,matching.length)} of {matching.length} matching Work · {rows.length} project Work records</p><button className="workspace-button" disabled={!offset} onClick={()=>change('workOffset',String(Math.max(0,offset-30)))}>Previous Work</button><button className="workspace-button" disabled={offset+30>=matching.length} onClick={()=>change('workOffset',String(offset+30))}>Next Work</button></div>}
 {rows&&!error&&(view==='calendar'?!buckets.size:!cards.length)&&<p>{view === 'calendar' ? 'No work scheduled for this month.' : 'No matching Work.'}</p>}
 {rows && !error && view === 'calendar' && <section aria-label="Calendar coverage">
   <p>{filtered.filter(c => !c.day).length} unscheduled · {filtered.filter(c => c.day && !c.day.startsWith(month+'-')).length} outside this month</p>
   <button type="button" className="workspace-button" onClick={() => change('workView','list')}>View work across all dates</button>
 </section>}
 <aside className="s21-strip"><div><h3>Project operations</h3><p>Check access, services, approvals and recovery options.</p></div>
   <button className="workspace-button" onClick={()=>onOpenService('overview')}>Open settings</button>
 </aside></section>
}

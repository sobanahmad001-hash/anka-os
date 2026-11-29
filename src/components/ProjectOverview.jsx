import SuggestedPageReview from './SuggestedPageReview.jsx'
import {useEffect,useState} from 'react'
import {readSharedWork} from '../data/sharedProjectWork.js'
import {WebsiteTrackingOverview} from './WebsiteTracking.jsx'
export default function ProjectOverview({workspace,onNavigate}){
 return <Overview key={workspace.project.organization_id+':'+workspace.project.id} workspace={workspace} onNavigate={onNavigate}/>
}
function Overview({workspace,onNavigate}){
 const [rows,setRows]=useState(null),[error,setError]=useState('')
 useEffect(()=>{const c=new AbortController();setRows(null);setError('');readSharedWork(workspace,c.signal,{includePageAssets:false}).then(r=>{if(!c.signal.aborted)setRows(r)}).catch(e=>{if(!c.signal.aborted)setError(e.message)});return()=>c.abort()},[workspace])
 const open=(rows||[]).filter(r=>!['done','cancelled','completed','declined','withdrawn','archived','delivered_published'].includes(r.workStatus))
 const today=new Date().toLocaleDateString('en-CA')
 const services=[['Branding & Design','branding-work'],['Website','website-work'],['Marketing','marketing-work']]
 return <section aria-label="Project overview" className="project-review">
  <h2>Project dashboard</h2><p className="review-note">{workspace.project.name} · Project overview</p>
  <WebsiteTrackingOverview project={workspace.project} onOpen={()=>onNavigate('website-work')}><SuggestedPageReview project={workspace.project}/></WebsiteTrackingOverview>
  <h3>Work by service</h3>
  {error?<p role="alert">{error}</p>:!rows?<p role="status">Loading project summary…</p>:<div className="review-metrics">{[['Open work',open.length],['Blocked',open.filter(r=>r.workStatus==='blocked').length],['Overdue',open.filter(r=>r.dueDate&&r.dueDate.slice(0,10)<today).length]].map(([label,count])=><article key={label}><small>{label}</small><strong>{count}</strong></article>)}</div>}
  <div className="review-services">{services.map(([name,tab])=><button key={tab} type="button" onClick={()=>onNavigate(tab)}><span><strong>{name}</strong>{rows&&!error&&<small>{open.filter(item=>item.group===name).length} open work items</small>}</span><span>{name==='Website'?'View pages':'View work'} →</span></button>)}</div>
  <button className="workspace-button mt-4" onClick={()=>onNavigate('work')}>Open Work</button>
 </section>
}

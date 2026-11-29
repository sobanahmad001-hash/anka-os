import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {usePageHealth} from './WebsitePageHealth.jsx'
import {summarizePageHealth} from '../data/websitePageHealth.js'

function pageStatus(row){
 if(!row)return 'Unknown'
 const {aspects}=summarizePageHealth(row)
 if(aspects.some(a=>a.issues||a.stale))return 'Needs review'
 return aspects.every(a=>a.status==='Checked')?'Healthy':'Partially checked'
}
export default function WebsiteUrlGroups({workspace,onOpen,refresh}){
 const {project}=workspace
 return <section aria-label="Suggested URL groups"><p className="review-note">Grouped by parent URL path</p>
 <Folder key={project.organization_id+':'+project.id} project={project} folder="/" refresh={refresh} onOpen={onOpen}/></section>
}
function Folder({project,folder,refresh,onOpen}){
 const [offset,setOffset]=useState(0),[expanded,setExpanded]=useState(null),[result,setResult]=useState(null),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  setResult(null);setError('');setExpanded(null)
  supabase.rpc('website_url_groups',{p_org:project.organization_id,p_project:project.id,p_folder:folder,p_offset:offset})
   .then(({data,error})=>{if(active){setResult(data);setError(error?.message||'')}})
   .catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[project.id,project.organization_id,folder,offset,refresh])
 const health=usePageHealth(project,result?.items.filter(r=>r.kind==='page').map(r=>r.id)||[],refresh)
 if(error)return <p role="alert">{error}</p>
 if(!result)return <p role="status">Loading groups…</p>
 const pages=result.items.filter(r=>r.kind==='page')
 const pageRow=row=>{
  const status=pageStatus(health.rows.find(r=>r.id===row.id))
  return <button type="button" key={row.id} className="review-page" onClick={()=>onOpen(row.id)}><span><strong>{row.title}</strong><small>{row.path} · {row.keywords} keywords</small></span><span className="review-pill" data-review={status==='Needs review'}>{status}</span></button>
 }
 return <div>{folder==='/'&&<small>{result.projectPages} project pages</small>}
 {result.items.filter(row=>row.kind==='folder').map(row=><div key={row.id}>
  <button type="button" className="review-folder" aria-label={(expanded===row.id?'Collapse ':'Expand ')+row.title} aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)}><span>{expanded===row.id?'▾':'▸'} {row.title}</span><small>{row.count} pages</small></button>
  {expanded===row.id&&<div className="review-group-children"><Folder project={project} folder={row.id} refresh={refresh} onOpen={onOpen}/></div>}
 </div>)}
 {folder==='/'&&pages.length>0?<details><summary className="review-folder">Top-level pages</summary>{pages.map(pageRow)}</details>:pages.map(pageRow)}
 {health.error&&<p role="alert">{health.error}</p>}
 {!result.total&&<p>No pages in this group.</p>}
 {result.total>25&&<nav aria-label={'Pagination for '+folder}><span>{offset+1}–{Math.min(offset+25,result.total)} of {result.total} entries </span><button className="workspace-button" disabled={!offset} onClick={()=>setOffset(offset-25)}>Previous entries</button><button className="workspace-button" disabled={offset+25>=result.total} onClick={()=>setOffset(offset+25)}>Next entries</button></nav>}</div>
}

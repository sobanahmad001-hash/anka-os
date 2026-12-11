import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {targetsFor} from '../data/websiteDashboard.js'
import {displayPageTitle} from '../data/projectWorkPipeline.js'

export default function WebsiteSearchSummary({project,pages}) {
 const [report,setReport]=useState(undefined),[error,setError]=useState('')
 useEffect(()=>{
   let active=true
   setReport(undefined);setError('')
   supabase.rpc('website_search_summary',{p_org:project.organization_id,p_project:project.id})
     .then(({data,error})=>{if(active){setReport(data);setError(error?.message||'')}})
     .catch(e=>{if(active)setError(e.message)})
   return ()=>{active=false}
 },[project.id,project.organization_id])
 const byUrl=new Map(pages.filter(p=>p.url).map(p=>[p.url,p]))
 const assignments=new Map()
 for(const p of pages) for(const target of targetsFor(p)){
   const key=target.query.trim().toLowerCase()
   if(!assignments.has(key)) assignments.set(key,new Set())
   assignments.get(key).add(p)
 }
 const missing=pages.filter(p=>!targetsFor(p).length)
 const shared=[...assignments].filter(([,matches])=>matches.size>1)
 const link=(p,label)=>p?<a href={pageWorkspacePath(project.id,p.id,'keywords')}>{label||displayPageTitle(p.title)||p.path}</a>:label
 return <section className="workspace-card p-4 space-y-3"><h3>Search performance</h3>
 <details><summary>{missing.length} pages without targets</summary><ul>{missing.map(p=><li key={p.id}>{link(p)}</li>)}</ul></details>
 <details><summary>{shared.length} keywords assigned to multiple pages</summary><ul>{shared.map(([key,matches])=><li key={key}>{key}<ul>{[...matches].map(p=><li key={p.id}>{link(p)}</li>)}</ul></li>)}</ul></details>
 {error?<p role="alert">{error}</p>:report===undefined?<p>Loading Search Console…</p>:!report?<p>No completed Search Console import for this project.</p>:<>
 <p>{report.start} to {report.end} · Imported page totals</p>
 <p>{report.clicks??'—'} clicks · {report.impressions??'—'} impressions · Average position {report.position==null?'Unmeasured':Number(report.position).toFixed(1)}</p>
 {['pages','queries'].map(kind=><details key={kind} open><summary>Leading {kind} by clicks</summary>
 {report[kind].length?<div className="overflow-x-auto"><table><thead><tr>{kind==='queries'&&<th>Query</th>}<th>Page</th><th>Clicks</th><th>Impressions</th><th>Avg. position</th></tr></thead>
 <tbody>{report[kind].map(r=><tr key={JSON.stringify([r.page,r.query])}>{kind==='queries'&&<td>{r.query}</td>}<td>{link(byUrl.get(r.page),r.page)}</td><td>{r.clicks}</td><td>{r.impressions}</td><td>{r.position==null?'Unmeasured':Number(r.position).toFixed(1)}</td></tr>)}</tbody></table></div>:<p>No reported {kind} in this period.</p>}</details>)}</>}
 </section>
}

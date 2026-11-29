import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import {usePageHealth} from './WebsitePageHealth.jsx'

export default function PageReviewSummary({project,page,refresh}){
 const health=usePageHealth(project,[page.id],refresh)
 const [keywords,setKeywords]=useState(null),[error,setError]=useState('')
 useEffect(()=>{
  let current=true
  setKeywords(null);setError('')
  supabase.rpc('website_keywords_table',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_search:'',p_state:'assigned',p_sort:'impressions',p_offset:0})
   .then(({data,error})=>{if(current){setError(error?.message||'');setKeywords(data)}})
   .catch(e=>{if(current)setError(e.message)})
  return ()=>{current=false}
 },[project.organization_id,project.id,page.id,refresh])
 const evidence=health.rows.find(r=>r.id===page.id)
 return <><section><h4>Page health</h4>{health.error?<p role="alert">{health.error}</p>:evidence?summarizePageHealth(evidence).aspects.map(a=><div key={a.key} className="my-3"><strong>{a.label}</strong> · {a.status}{a.stale?' · Recheck due':''}{a.checks.filter(c=>c.state==='issue').map(c=><p className="review-note" key={c.label}>{c.label} · {c.detail}</p>)}</div>):<p>Health evidence unavailable.</p>}</section>
 <section><h4>Tracked keywords</h4>{error?<p role="alert">{error}</p>:!keywords?<p>Loading keywords…</p>:keywords.items.length?<><small>Average position · {keywords.end||'Latest available period'}</small>{keywords.items.slice(0,5).map(k=><p key={k.query} className="flex justify-between gap-3"><span>{k.query}</span><strong>{k.position?.toFixed(1)??'Unmeasured'}</strong></p>)}{keywords.total>5&&<small>Showing 5 of {keywords.total} terms.</small>}</>:<p>No assigned keywords in this report.</p>}</section>
 <section><h4>Latest detected change</h4><p>{evidence?.observation?.changedAt||'No change recorded.'}</p></section></>
}

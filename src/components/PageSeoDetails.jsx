import WebsitePageDesign from './WebsitePageDesign.jsx'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {usePageHealth} from './WebsitePageHealth.jsx'
import {SearchConsolePage} from './SearchConsole.jsx'
import GoogleIndexInspection from './GoogleIndexInspection.jsx'
import WebsitePageResearch from './WebsitePageResearch.jsx'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import {recordedNextAction} from '../data/projectWorkPipeline.js'

export default function PageSeoDetails({project,pageId,page:provided,refresh}){
 return <ScopedPageSeo key={project.organization_id+':'+project.id+':'+(provided?.id||pageId)} project={project} pageId={provided?.id||pageId} provided={provided} refresh={refresh}/>
}

function ScopedPageSeo({project,pageId,provided,refresh}){
 const [loaded,setLoaded]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const page=provided||loaded
 const health=usePageHealth(project,[pageId],refresh)
 useEffect(()=>{
  if(provided)return
  let active=true
  setLoaded(null);setError('');setLoading(true)
  supabase.rpc('website_page_index',{p_org:project.organization_id,p_project:project.id,p_page:pageId})
   .then(({data,error})=>{if(active){setLoading(false);if(error)setError('Page SEO details could not be loaded.');else setLoaded(data?.items?.find(p=>p.id===pageId)||null)}})
   .catch(()=>{if(active){setLoading(false);setError('Page SEO details could not be loaded.')}})
  return()=>{active=false}
 },[project.organization_id,project.id,pageId,provided,refresh])
 const row=health.rows.find(r=>r.id===pageId)
 const source=row?.source
 const meta=page?.url&&source?.url===page.url&&source?.meta?.url===page.url?source.meta:null
 const targets=page?.mode==='undecided'?(page.sourceTargets||[]).map(t=>({query:t.source?.term,role:t.role,intent:t.source?.intent,locale:t.source?.locale})):(page?.targets||[])
 const manual=row?.manual,check=manual?.check
 const changed=!!row?.observation?.changedAt&&(!check?.checked_at||Date.parse(row.observation.changedAt)>Date.parse(check.checked_at))
 const indexed=check?.evidence?.indexed
 const current=typeof indexed==='boolean'&&!manual?.recheck_required&&!changed
 return <section aria-label="Page SEO details" className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
  <h3>Page SEO details</h3>
  {error&&<p role="alert">{error}</p>}
  {!page?<p>{loading?'Loading page evidence…':'Page evidence unavailable.'}</p>:<>
   <p>Intended URL: {page.url||'Not recorded'}</p>
   <WebsitePageDesign project={project} page={page}/>
   <section aria-label="Assigned page targets"><h4>Assigned page targets</h4><p>Planned keywords are separate from measured Google queries.</p>
    {targets.length?<ul>{targets.map((t,i)=><li key={i}><strong>{t.query}</strong> · {t.role} · {t.intent||'Intent unspecified'} · {t.locale||'Locale unspecified'}</li>)}</ul>:<p>{page.mode==='none'?'No organic target selected.':'No keyword targets assigned.'}</p>}
   </section>
   <SearchConsolePage key={page.id+':'+refresh} project={project} page={page}/>
   <GoogleIndexInspection project={project} page={page}/>
   <WebsitePageResearch project={project} page={page}/>
   <details><summary>Manual indexing evidence</summary>
    <p>{current?(indexed?'Indexed · recorded manual inspection':'Not indexed · recorded manual inspection'):'Manual index status unknown · no current dated manual inspection available.'}</p>
    <p>Inspection date: {check?.checked_at||'Not recorded'} · Source: {check?'Manual page check':'No saved inspection'}</p>
    {typeof indexed==='boolean'&&!current&&<p>Historical result: {indexed?'Indexed':'Not indexed'} · recheck required.</p>}
    {check?.evidence?.evidence_url&&<p>Inspection evidence: {check.evidence.evidence_url}</p>}
    <p>Search impressions, HTTP success and canonical tags do not establish current Google indexation.</p>
   </details>
   <section aria-label="On-page fields and findings"><h4>On-page fields and findings</h4>
    <p>Page observation: {source?.observedAt||'No dated observation recorded'} · Latest check: {row?.observation?.checkedAt||'Not recorded'}</p>
    <dl>{[['title','Title'],['description','Meta description'],['h1','H1'],['canonical','Canonical'],['status','HTTP status']].map(([key,label])=><div key={key}><dt><strong>{label}</strong></dt><dd>{meta?.[key]??'Not observed'}{meta?.[key]===''?'Missing in retained observation':''}</dd></div>)}</dl>
    {health.error?<p role="alert">{health.error}</p>:!row?<p>Loading health evidence…</p>:summarizePageHealth(row).aspects.map(a=><div key={a.key}><h5>{a.label}: {a.status}{a.stale?' · Recheck due':''}</h5><p>Checked: {a.lastChecked||'Unknown'}{a.dataThrough?' · Data through '+a.dataThrough:''}</p><ul>{a.checks.filter(c=>c.state!=='checked').map(c=><li key={c.label}>{c.label}: {c.state==='issue'?'Needs attention':'Not checked'} · {c.detail}</li>)}</ul></div>)}
   </section>
   <section><h4>Next action</h4><p>{recordedNextAction(page.brief)||'Review missing or stale evidence and record the next action on this page.'}</p></section>
   <details><summary>Earlier page reviews and evidence</summary><p className="whitespace-pre-wrap">{page.brief||'No page review recorded.'}</p></details>
  </>}
 </section>
}

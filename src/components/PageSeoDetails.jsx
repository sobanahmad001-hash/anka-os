import WebsitePageContent from './WebsitePageContent.jsx'
import {pageAreas,pageWorkspacePath} from '../data/websitePageWorkspace.js'
import WebsitePageArticleLinks from './WebsitePageArticleLinks.jsx'
import KeywordAssessment from './KeywordAssessment.jsx'
import WebsiteSchemaReview from './WebsiteSchemaReview.jsx'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {usePageHealth} from './WebsitePageHealth.jsx'
import {SearchConsolePage} from './SearchConsole.jsx'
import GoogleIndexInspection from './GoogleIndexInspection.jsx'
import WebsitePageResearch from './WebsitePageResearch.jsx'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import {displayPageTitle,latestManualSeoReview,recordedNextAction} from '../data/projectWorkPipeline.js'

export default function PageSeoDetails({project,pageId,page:provided,refresh,initialArea='content'}){
 return <ScopedPageSeo key={project.organization_id+':'+project.id+':'+(provided?.id||pageId)+':'+initialArea} project={project} pageId={provided?.id||pageId} provided={provided} refresh={refresh} initialArea={initialArea}/>
}

const areas=pageAreas

function ScopedPageSeo({project,pageId,provided,refresh,initialArea}){
 const [loaded,setLoaded]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const [area,setArea]=useState(areas[initialArea]?initialArea:'content'),[visited,setVisited]=useState({content:true,[initialArea]:true})
 const [content,setContent]=useState({row:null,loading:true,error:''}),[revision,reload]=useState(0)
 const page=loaded&&(!provided||(loaded.revision??0)>=(provided.revision??0))?loaded:provided
 const choose=key=>{if(key==='design'){globalThis.location.assign(pageWorkspacePath(project.id,pageId,'design'));return}setArea(key);setVisited(previous=>({...previous,[key]:true}));if(globalThis.location&&globalThis.history){const url=new URL(globalThis.location.href);url.searchParams.set('pageArea',key);globalThis.history.replaceState(null,'',url)}}
 const onSaved=()=>reload(n=>n+1)
 const health=usePageHealth(project,[pageId],String(refresh)+':'+revision)
 useEffect(()=>{
  if(provided&&!revision)return
  let active=true
  setError('');setLoading(true)
  supabase.rpc('website_page_index',{p_org:project.organization_id,p_project:project.id,p_page:pageId})
   .then(({data,error})=>{if(active){setLoading(false);if(error)setError('Page SEO details could not be loaded.');else setLoaded(data?.items?.find(p=>p.id===pageId)||null)}})
   .catch(()=>{if(active){setLoading(false);setError('Page SEO details could not be loaded.')}})
  return()=>{active=false}
 },[project.organization_id,project.id,pageId,provided,refresh,revision])
 const row=health.rows.find(r=>r.id===pageId)
 const source=row?.source
 const meta=page?.url&&source?.url===page.url&&source?.meta?.url===page.url?source.meta:null
 const targets=page?.mode==='undecided'?(page.sourceTargets||[]).map(t=>({query:t.source?.term,role:t.role,intent:t.source?.intent,locale:t.source?.locale})):(page?.targets||[])
 const manual=row?.manual,check=manual?.check
 const changed=!!row?.observation?.changedAt&&(!check?.checked_at||Date.parse(row.observation.changedAt)>Date.parse(check.checked_at))
 const signoff=latestManualSeoReview(page?.brief,page?.url)
 const indexed=check?.evidence?.indexed
 const current=typeof indexed==='boolean'&&!manual?.recheck_required&&!changed
 return <section aria-label="Page SEO details" className="min-w-0 space-y-4 [overflow-wrap:anywhere]">

  {error&&<p role="alert">{error}</p>}
  {!page?<p>{loading?'Loading page evidence…':'Page evidence unavailable.'}</p>:<>
   <p>Intended URL: {page.url||'Not recorded'}</p>
   <nav aria-label="Page workspace" className="flex flex-wrap gap-2">{Object.entries(areas).map(([key,label])=><button key={key} type="button" className={area===key?'workspace-button workspace-button-primary':'workspace-button'} aria-pressed={area===key} onClick={()=>choose(key)}>{label}</button>)}</nav>
   <div hidden={area!=='content'}><WebsitePageContent project={project} page={page} design={content.row}/></div>
   <div hidden><WebsitePageDesign project={project} page={page} onContentChange={setContent} renderDesign={false}/></div>
   {area==='brand'&&<section><h4>Brand context</h4><p>Use the project’s saved brand guidance and approvals. A design proposal does not approve its wording.</p><a href={'?tab=project-chat&workView=pipeline&pipelineService=branding&channel=branding&designBranch=guidelines'}>Open saved brand guidelines</a><p className="whitespace-pre-wrap">{page.brief||'No page brief recorded.'}</p></section>}
   {visited.keywords&&<div hidden={area!=='keywords'} className="space-y-3">
   <section aria-label="Assigned page targets"><h4>{page.mode==='undecided'?'Saved strategy targets · no manual override':'Assigned page targets'}</h4><p>Planned keywords are separate from measured Google queries.</p>
    {targets.length?<ul>{targets.map((t,i)=><li key={i}><strong>{t.query}</strong> · {t.role} · {t.intent||'Intent unspecified'} · {t.locale||'Locale unspecified'}</li>)}</ul>:<p>{page.mode==='none'?'No organic target selected.':'No keyword targets assigned.'}</p>}
   </section>
   <SearchConsolePage key={page.id+':'+refresh} project={project} page={page}/>

   <WebsitePageResearch project={project} page={page}/>
   <KeywordAssessment project={project} page={page} onChanged={onSaved}/>
   </div>}
   {visited.technical&&<div hidden={area!=='technical'} className="space-y-3">
   <GoogleIndexInspection project={project} page={page}/>
   <WebsiteSchemaReview key={page.id+':'+page.revision} project={project} page={page} onSaved={onSaved}/>
   <details><summary>Manual indexing evidence</summary>
    <p>{current?(indexed?'Indexed · recorded manual inspection':'Not indexed · recorded manual inspection'):'Manual index status unknown · no current dated manual inspection available.'}</p>
    <p>Inspection date: {check?.checked_at||'Not recorded'} · Source: {check?'Manual page check':'No saved inspection'}</p>
    {typeof indexed==='boolean'&&!current&&<p>Historical result: {indexed?'Indexed':'Not indexed'} · recheck required.</p>}
    {check?.evidence?.evidence_url&&<p>Inspection evidence: {check.evidence.evidence_url}</p>}
    <p>Search impressions, HTTP success and canonical tags do not establish current Google indexation.</p>
   </details>
   <section><h4>Technical page observations</h4><p>Observation date: {source?.observedAt||'Unknown'}</p><p>Canonical: {meta?.canonical||'Not observed'}</p><p>HTTP: {meta?.status??'Not observed'}</p><p>Robots: {meta?.robots?JSON.stringify(meta.robots):'Not observed'} · Header: {meta?.robotsHeader||'Not observed'}</p><p>Sitemap membership: no retained page-level membership evidence is available in this view.</p>{row&&summarizePageHealth(row).aspects.filter(a=>a.key==='technical').map(a=><ul key={a.key}>{a.checks.map(c=><li key={c.label}>{c.label}: {c.state} · {c.detail}</li>)}</ul>)}<a href="?tab=website-work&websiteView=connectors&pipelineService=website&workView=pipeline">Shared site settings and connectors</a><p>These are observations. Canonical, robots and sitemap writes depend on the connected site’s supported receiver.</p></section>
   </div>}
   {visited.onpage&&<div hidden={area!=='onpage'}>   <section aria-label="On-page fields and findings"><h4>On-page fields and findings</h4>
    <p>Page observation: {source?.observedAt||'No dated observation recorded'} · Latest check: {row?.observation?.checkedAt||'Not recorded'}</p>
    <dl>{[['title','Title'],['description','Meta description'],['h1','H1']].map(([key,label])=><div key={key}><dt><strong>{label}</strong></dt><dd>{meta?.[key] == null ? 'Not observed' : displayPageTitle(meta[key])}{meta?.[key]===''?'Missing in retained observation':''}</dd></div>)}</dl>
    {health.error?<p role="alert">{health.error}</p>:!row?<p>Loading health evidence…</p>:summarizePageHealth(row).aspects.filter(a=>a.key==='onpage').map(a=><div key={a.key}><h5>{a.label}: {a.status}{a.stale?' · Recheck due':''}</h5><p>Checked: {a.lastChecked||'Unknown'}{a.dataThrough?' · Data through '+a.dataThrough:''}</p><ul>{a.checks.filter(c=>c.state!=='checked').map(c=><li key={c.label}>{c.label}: {c.state==='issue'?'Needs attention':'Not checked'} · {c.detail}</li>)}</ul></div>)}
   </section></div>}
   {['onpage','technical','wordpress'].includes(area)&&<aside aria-label="Evidence for this page" className="workspace-card p-3">
    <h4>Evidence for this page</h4>
    <dl>
     <dt>Manual SEO review</dt><dd>{signoff ? (signoff.passed ? 'Passed for the reviewed URL' : 'No matching pass')+' · '+signoff.date : 'No dated sign-off in the page brief'}</dd>
     <dt>Live page observation</dt><dd>{health.error ? 'Unavailable' : !health.scope && !row ? 'Checking…' : meta && source?.observedAt ? source.observedAt : 'No dated observation for this URL'}</dd>
     <dt>Publication</dt><dd><a href={pageWorkspacePath(project.id,page.id,'design')}>Check the WordPress receipt for the saved design</a></dd>
    </dl>
   </aside>}
   {area==='wordpress'&&<section><h4>WordPress preview, publication and live verification</h4><p>Open the exact saved design to inspect the current receiver capability, approval and draft/publication receipts. Draft-only receivers cannot publish. A draft receipt does not verify a live page.</p><a href={pageWorkspacePath(project.id,page.id,'design')}>Open this page’s exact design and WordPress controls</a><p>Observed live page: {source?.observedAt||'Not observed'}</p>{page.url&&<a href={page.url} target="_blank" rel="noreferrer">Open intended live URL</a>}</section>}
   {visited.articles&&<div hidden={area!=='articles'}><WebsitePageArticleLinks project={project} page={page}/></div>}
   <details><summary>Related articles</summary><WebsitePageArticleLinks project={project} page={page}/></details><section><h4>Next action</h4><p>{recordedNextAction(page.brief)||'Review missing or stale evidence and record the next action on this page.'}</p></section>

  </>}
 </section>
}

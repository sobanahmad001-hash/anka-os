import WorkCardAssets from './WorkCardAssets.jsx'
import WebsitePageArticleLinks from './WebsitePageArticleLinks.jsx'
import KeywordAssessment from './KeywordAssessment.jsx'
import WebsiteSchemaReview from './WebsiteSchemaReview.jsx'
import {workRecordPath} from '../data/workItemExperience.js'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {usePageHealth} from './WebsitePageHealth.jsx'
import {SearchConsolePage} from './SearchConsole.jsx'
import GoogleIndexInspection from './GoogleIndexInspection.jsx'
import WebsitePageResearch from './WebsitePageResearch.jsx'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import {recordedNextAction} from '../data/projectWorkPipeline.js'

export default function PageSeoDetails({project,pageId,page:provided,refresh,initialArea='content'}){
 return <ScopedPageSeo key={project.organization_id+':'+project.id+':'+(provided?.id||pageId)+':'+initialArea} project={project} pageId={provided?.id||pageId} provided={provided} refresh={refresh} initialArea={initialArea}/>
}

const areas={content:'Content & FAQs',keywords:'Keywords & search',design:'Design & SEO review',articles:'Related articles'}

function PageCopy({content,page,project}){
 const proposal=content.row?.evidence?.design?.proposal
 const sections=proposal?.content?.sections||[]
 const faqKeys=new Set(proposal?.layout?.sections?.filter(item=>item.component==='faq').map(item=>item.source_key))
 return <section className="space-y-3" aria-label="Page copy and FAQs">
  <h4>Content &amp; FAQs</h4>
  {content.loading?<p>Loading saved page copy…</p>:content.error?<p role="alert">Saved design copy could not be loaded.</p>:!sections.length?<p>No page copy or FAQs have been saved in a design proposal.</p>:<>
   <p>{proposal.content.title} · Saved proposal{content.row.created_at?' · '+content.row.created_at.slice(0,10):''}</p>
   {sections.map(section=><details key={section.key} className="border-b py-2"><summary>{section.heading}</summary>
    {section.eyebrow&&<small>{section.eyebrow}</small>}{section.paragraphs?.map((text,i)=><p key={i}>{text}</p>)}
    {section.items?.map((item,i)=><div key={i}><strong>{item.title}</strong><p>{item.body}</p></div>)}
    {[section.action,section.secondary_action].filter(Boolean).map((a,i)=><p key={i}>{a.label} · {a.path}</p>)}
   </details>)}
   {!faqKeys.size&&<p>No FAQ section in this saved proposal.</p>}
  </>}
  <details><summary>Page brief and recorded reviews</summary><p className="whitespace-pre-wrap">{page.brief||'No page brief recorded.'}</p></details>
  <section><h5>Page drafts and assets</h5><WorkCardAssets project={project} cardKey={'page:'+page.id}/></section>
  {page.work?.length>0&&<section><h5>Linked work</h5><ul>{page.work.map(work=>{
   const path=workRecordPath(work.kind,work.id)
   return <li key={work.kind+work.id}>{path?<a href={path}>{work.title}</a>:work.title}{work.status&&' · '+work.status}</li>
  })}</ul></section>}
 </section>
}

function ScopedPageSeo({project,pageId,provided,refresh,initialArea}){
 const [loaded,setLoaded]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const [area,setArea]=useState(initialArea),[visited,setVisited]=useState({content:true,[initialArea]:true})
 const [content,setContent]=useState({row:null,loading:true,error:''}),[revision,reload]=useState(0)
 const page=loaded&&(!provided||(loaded.revision??0)>=(provided.revision??0))?loaded:provided
 const choose=key=>{setArea(key);setVisited(previous=>({...previous,[key]:true}))}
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
 const indexed=check?.evidence?.indexed
 const current=typeof indexed==='boolean'&&!manual?.recheck_required&&!changed
 return <section aria-label="Page SEO details" className="min-w-0 space-y-4 [overflow-wrap:anywhere]">

  {error&&<p role="alert">{error}</p>}
  {!page?<p>{loading?'Loading page evidence…':'Page evidence unavailable.'}</p>:<>
   <p>Intended URL: {page.url||'Not recorded'}</p>
   <nav aria-label="Page workspace" className="flex flex-wrap gap-2">{Object.entries(areas).map(([key,label])=><button key={key} type="button" className={area===key?'workspace-button workspace-button-primary':'workspace-button'} aria-pressed={area===key} onClick={()=>choose(key)}>{label}</button>)}</nav>
   <div hidden={area!=='content'}><PageCopy content={content} page={page} project={project}/></div>
   <div hidden={area!=='design'}><WebsitePageDesign project={project} page={page} onContentChange={setContent} renderDesign={!!visited.design}/></div>
   {visited.keywords&&<div hidden={area!=='keywords'} className="space-y-3">
   <section aria-label="Assigned page targets"><h4>Assigned page targets</h4><p>Planned keywords are separate from measured Google queries.</p>
    {targets.length?<ul>{targets.map((t,i)=><li key={i}><strong>{t.query}</strong> · {t.role} · {t.intent||'Intent unspecified'} · {t.locale||'Locale unspecified'}</li>)}</ul>:<p>{page.mode==='none'?'No organic target selected.':'No keyword targets assigned.'}</p>}
   </section>
   <SearchConsolePage key={page.id+':'+refresh} project={project} page={page}/>

   <WebsitePageResearch project={project} page={page}/>
   <KeywordAssessment project={project} page={page} onChanged={onSaved}/>
   </div>}
   {visited.design&&<div hidden={area!=='design'} className="space-y-3">
   <GoogleIndexInspection project={project} page={page}/>
   <WebsiteSchemaReview key={page.id+':'+page.revision} project={project} page={page} onSaved={onSaved}/>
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
   </div>}
   {visited.articles&&<div hidden={area!=='articles'}><WebsitePageArticleLinks project={project} page={page}/></div>}
   <section><h4>Next action</h4><p>{recordedNextAction(page.brief)||'Review missing or stale evidence and record the next action on this page.'}</p></section>

  </>}
 </section>
}

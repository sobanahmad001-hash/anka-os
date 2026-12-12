import {useEffect, useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {approvedBrandVersion} from '../data/manualBranding.js'
import {isFoundationCard} from '../data/projectBrandFoundation.js'
import {departmentCards} from '../data/departmentCards.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {brandGuidelinePath} from '../data/brandGuidelineContext.js'
import {createMarketingActivityRepository} from '../data/marketingActivityRepository.js'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import './projectWorkHandoff.css'

const websiteStages = [
  ['keywords','Keywords & research'], ['content','Page copy'], ['design','Page design'],
  ['onpage','On-page SEO'], ['technical','Technical SEO'], ['wordpress','WordPress & live verification'],
]

function projectPath(id, params) {
  return '/sphere/workspace/projects/'+id+'?'+new URLSearchParams(params)
}

const priorityStatuses = new Map([['blocked',0],['in_review',1],['review',1],['in_progress',2],['not_started',3],['open',3],['planned',3]])
function PriorityWork({rows,visible}) {
  const unique = new Map()
  for (const track of visible) {
    for (const row of departmentCards(track,rows).records) {
      if (row.href && priorityStatuses.has(row.workStatus||row.status)) unique.set(row.key,row)
    }
  }
  const rank = r=>priorityStatuses.get(r.workStatus||r.status)
  const sorted = [...unique.values()].sort((a,b)=>rank(a)-rank(b)||
    (a.dueDate||'9999').localeCompare(b.dueDate||'9999')||a.title.localeCompare(b.title)||a.key.localeCompare(b.key))
  if (!sorted.length) return null
  return <section className="handoff-priority" aria-label="Work by priority"><h4>Work by priority</h4>
    <p>Blocked work and reviews come first.</p>
    <Link className="handoff-action handoff-continue" to={sorted[0].href}>Continue next task · {sorted[0].title}</Link>
    <ul>{sorted.slice(0,5).map(row=><li key={row.key}><Link to={row.href}>
      <span><strong>{row.title}</strong><small>{[row.group,row.owner,row.dueDate].filter(Boolean).join(' · ')}</small></span>
      <span className="handoff-status">{(row.workStatus||row.status).replaceAll('_',' ')}</span><span aria-hidden="true">›</span>
    </Link></li>)}</ul>
  </section>
}

async function readPageNextStep(project, pageId, signal) {
  const args = {p_org:project.organization_id, p_project:project.id, p_page:pageId}
  async function read(name, input) {
    const {data,error} = await supabase.rpc(name,input).abortSignal(signal)
    if (error) throw error
    return data
  }
  const [health] = await read('website_page_health',{p_org:args.p_org,p_project:args.p_project,p_pages:[pageId]})
  if (health?.id !== pageId) throw Error('Page evidence is unavailable.')
  if (!health.targets?.some(t=>t.query)) return ['keywords','Review keyword targets']
  const copy = await read('website_page_content_state',{...args,p_version:null})
  if (!copy.approved?.length) return ['content','Review page copy']
  const designs = await read('read_website_page_design',args)
  const current = designs.find(row=>row.evidence?.design?.proposal)
  if (!current) return ['design','Open page design']
  const draft = await read('read_website_design_draft',{...args,p_reply:current.id})
  if (!draft.approvals?.length) return ['design','Review page design']
  const aspects = summarizePageHealth(health).aspects
  for (const [id,label] of websiteStages.filter(([id])=>id==='onpage'||id==='technical')) {
    if (aspects.find(aspect=>aspect.key===id)?.status!=='Checked') return [id,'Review '+label]
  }
  return ['wordpress','Review WordPress & live verification']
}

function WebsiteLane({project, pages, selected, onSelect}) {
  const row = pages.find(r=>r.page.id===selected) || pages.find(r=>r.page.path==='/') || pages[0]
  const pageId = row?.page.id
  const [step,setStep] = useState(null)
  const [attempt,retry] = useState(0)
  useEffect(()=>{
    if (!pageId) return
    const controller = new AbortController()
    readPageNextStep(project,pageId,controller.signal)
      .then(next=>{if(!controller.signal.aborted)setStep({pageId,next})})
      .catch(()=>{if(!controller.signal.aborted)setStep({pageId,error:true})})
    return ()=>controller.abort()
  },[project,pageId,attempt])
  const state = step?.pageId===pageId ? step : null
  const structure = projectPath(project.id,{tab:'website-work',websiteView:'structure'})
  return <section className="handoff-lane" aria-label="Website production">
    <h4>Website production</h4>
    <Link to={brandGuidelinePath(project.id,'website')}>Website brand guidelines</Link>
    <p>{pages.length} {pages.length===1?'page':'pages'} in the site structure</p>
    {row ? <>
      <label>Website page<select value={pageId} onChange={e=>onSelect(e.target.value)}>{pages.map(r=><option key={r.key} value={r.page.id}>{r.title} · {r.page.path}</option>)}</select></label>
      {row.nextAction&&<p><strong>Recorded next action</strong> · {row.nextAction}</p>}
      {state?.next ? <Link className="handoff-action" to={pageWorkspacePath(project.id,pageId,state.next[0])}>{state.next[1]}</Link> :
        state?.error ? <p role="status">Page progress couldn’t be loaded. <button onClick={()=>{setStep(null);retry(n=>n+1)}}>Retry</button></p> : <p role="status">Checking page progress…</p>}
      <details><summary>Website stages</summary><ol><li><Link to={structure}>Site structure</Link></li>
        {websiteStages.map(([id,label])=><li key={id}><Link to={pageWorkspacePath(project.id,pageId,id)}>{label}</Link></li>)}
      </ol></details>
    </> : <Link className="handoff-action" to={structure}>Set up site structure</Link>}
  </section>
}

function MarketingLane({project, engagementId, selected, onSelect}) {
  const [state,setState] = useState(null)
  const [attempt,retry] = useState(0)
  useEffect(()=>{
    if (!engagementId) return
    const controller = new AbortController()
    const scope = {organizationId:project.organization_id,projectId:project.id,engagementId}
    createMarketingActivityRepository(supabase,scope,controller.signal).load()
      .then(result=>{if(!controller.signal.aborted)setState({items:result.activities})})
      .catch(()=>{if(!controller.signal.aborted)setState({error:true})})
    return ()=>controller.abort()
  },[project.id,project.organization_id,engagementId,attempt])
  const items = state?.items||[]
  const recordKey = r=>r.record_kind+':'+r.record_id
  const activity = items.find(r=>recordKey(r)===selected)||items.find(r=>!['completed','done','cancelled'].includes(r.status))||items[0]
  const href = (view,extra={})=>projectPath(project.id,{tab:'marketing-work',marketingView:view,...extra})
  const calendar = href('calendar',{calendarChannel:'all'})
  return <section className="handoff-lane" aria-label="Marketing production">
    <h4>Marketing</h4>
    <Link to={brandGuidelinePath(project.id,'marketing')}>Marketing brand guidelines</Link>
    {!engagementId ? <p>Set up a project engagement to start planning.</p> :
      !state ? <p role="status">Loading calendar activities…</p> :
      state.error ? <p role="status">Calendar activities couldn’t be loaded. <button onClick={()=>{setState(null);retry(n=>n+1)}}>Retry</button></p> :
      <p>{items.length} {items.length===1?'calendar activity':'calendar activities'}</p>}
    {activity ? <>
      <label>Marketing activity<select value={recordKey(activity)} onChange={e=>onSelect(e.target.value)}>{items.map(r=><option key={recordKey(r)} value={recordKey(r)}>{r.title}</option>)}</select></label>
      <p>{[activity.channel,activity.publish_date||'Unscheduled',activity.status?.replaceAll('_',' ')].filter(Boolean).join(' · ')}</p>
      <Link className="handoff-action" to={'/sphere/workspace/items/'+activity.record_kind+'/'+activity.record_id}>Open activity card</Link>
    </> : <Link className="handoff-action" to={calendar}>Open planning calendar</Link>}
    <details><summary>Marketing stages</summary><ol>
      <li><Link to={href('campaigns')}>Campaign plan</Link></li>
      <li><Link to={calendar}>Calendar & activities</Link></li>
      <li><Link to={projectPath(project.id,{tab:'branding-work',workView:'pipeline',designBranch:'marketing',pipelineService:'marketing'})}>Marketing creatives</Link></li>
      {activity&&<li><Link to={'/sphere/workspace/items/'+activity.record_kind+'/'+activity.record_id}>Review activity & delivery evidence</Link></li>}
      <li><Link to={href('results')}>Campaign results</Link></li>
    </ol></details>
  </section>
}

export default function ProjectWorkHandoff({workspace,rows,selectedServices,params,onSelect}) {
  const {project,engagement} = workspace
  const foundations = rows.filter(isFoundationCard)
  const ids = new Set(rows.filter(r=>isFoundationCard(r)||r.brandKind==='visual_identity_guide').map(r=>r.deliverableId).filter(Boolean))
  const approved = (workspace.deliverables||[]).filter(d=>ids.has(d.id)).flatMap(d=>{
    const version = d.versions.find(v=>approvedBrandVersion(d,v.id))
    return version ? [{id:d.id,title:d.title,version:version.version_number}] : []
  })
  return <section className="work-handoff" aria-label="Project workflow">
    {selectedServices.includes('branding')&&<div className="handoff-foundation">
      <div><h3>Brand guidelines</h3><p>Shared direction for Website production and Marketing.</p>
        {approved.length>0 ? <ul>{approved.map(v=><li key={v.id}>{v.title} · approved version {v.version}</li>)}</ul> :
          <p>{foundations.length?'Foundation card saved · no linked approval recorded.':'Set up the brand foundation for this project.'}</p>}</div>
      <div className="handoff-links">
        <Link className="handoff-action" to={projectPath(project.id,{tab:'work',workView:'pipeline',brandView:'foundation',pipelineService:'branding'})}>{foundations.length?'Open brand foundation':'Set up brand foundation'}</Link>
        <Link to={brandGuidelinePath(project.id,'general')}>General brand guidelines</Link>
      </div>
    </div>}
    <div className="handoff-lanes">
      {selectedServices.includes('website')&&<WebsiteLane project={project} pages={rows.filter(r=>r.page?.id)} selected={params.get('handoffPage')} onSelect={v=>onSelect('handoffPage',v)}/>}
      {selectedServices.includes('marketing')&&<MarketingLane key={engagement?.id||'no-engagement'} project={project} engagementId={engagement?.id} selected={params.get('handoffActivity')} onSelect={v=>onSelect('handoffActivity',v)}/>}
    </div>
    <PriorityWork rows={rows} visible={selectedServices}/>
  </section>
}

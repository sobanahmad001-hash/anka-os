import {useEffect,useRef,useState} from 'react'
import WorkshopDestination from './WorkshopDestination.jsx'; import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import ContentImportReview from './ContentImportReview.jsx'
import WebsitePageResearch from './WebsitePageResearch.jsx'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import ProjectCreativeLibrary from './ProjectCreativeLibrary.jsx'
import WebsiteConnectors from './WebsiteConnectors.jsx'
import {useOrganization} from '../context/OrganizationContext.jsx'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'

function PageTools({project}) {
  const [pages,setPages]=useState([]),[selected,setSelected]=useState('')
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      const result=[]
      for(let offset=0;;){
        const {data,error}=await supabase.rpc('website_page_index',{p_org:project.organization_id,p_project:project.id,p_offset:offset}).abortSignal(controller.signal)
        if(error)throw error
        result.push(...data.items)
        offset+=data.items.length
        if(!data.items.length||offset>=data.total)break
      }
      if(!controller.signal.aborted){setPages(result);setSelected(result.length===1?result[0].id:'')}
    }
    setLoading(true);setError('')
    load().catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return ()=>controller.abort()
  },[project.id,project.organization_id,attempt])
  const page=pages.find(item=>item.id===selected)
  if(error)return <p role="alert">{error} <button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry loading pages</button></p>
  if(loading)return <p role="status">Loading project pages…</p>
  if(!pages.length)return <p>Add a page in Site structure to start its keyword research.</p>
  return <div className="space-y-3"><label>Website page <select value={selected} onChange={e=>setSelected(e.target.value)}>
    <option value="">Choose a page</option>{pages.map(p=><option key={p.id} value={p.id}>{p.title} · {p.path}</option>)}</select></label>
    {page&&<SelectedPage key={page.id} project={project} id={page.id}/>}
  </div>
}

function SelectedPage({project,id}) {
  const [page,setPage]=useState(null),[error,setError]=useState(''),[attempt,retry]=useState(0)
  const [design,setDesign]=useState(false),[research,setResearch]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      const {data,error}=await supabase.rpc('website_page_index',{p_org:project.organization_id,p_project:project.id,p_page:id}).abortSignal(controller.signal)
      if(error)throw error
      const record=data?.items?.find(item=>item.id===id)
      if(!record)throw new Error('The selected page is no longer available.')
      if(!controller.signal.aborted)setPage(record)
    }
    setError('')
    load().catch(reason=>{if(!controller.signal.aborted)setError(reason.message)})
    return ()=>controller.abort()
  },[project.organization_id,project.id,id,attempt])
  if(error)return <p role="alert">{error} <button onClick={()=>retry(n=>n+1)}>Retry page</button></p>
  if(!page)return <p role="status">Opening page…</p>
  return <section aria-label="Selected website page">
      <details onToggle={e=>{if(e.currentTarget.open)setResearch(true)}}><summary>Keywords and competitor research</summary>{research&&<WebsitePageResearch project={project} page={page}/>}</details>
      <nav aria-label="Selected page tools" className="flex flex-wrap gap-3">{[['keywords','Review keyword assignments'],['content','Review written content'],['design','Open Page design']].map(([area,label])=><Link key={area} to={pageWorkspacePath(project.id,page.id,area)}>{label}</Link>)}</nav>
      <details onToggle={e=>{if(e.currentTarget.open)setDesign(true)}}><summary>Page design and WordPress draft</summary>{design&&<WebsitePageDesign project={project} page={page}/>}</details>
      <Link to={pageWorkspacePath(project.id,page.id,'wordpress')}>Review WordPress publication and live checks</Link>
  </section>
}

export default function WorkshopContentTools({workspace,actorId,signal,onLockChange,toolRequest,selection,onTarget,disabled,draftNotice}) {
  const {activeOrganizationId,activeMembership}=useOrganization()
  const {project,engagement}=workspace
  const [researchOpened,setResearchOpened]=useState(false)
  const [creatives,setCreatives]=useState(false),[connectors,setConnectors]=useState(false)
  const tools=useRef(null)
  useEffect(()=>{
    if(!toolRequest)return
    const panel=tools.current?.querySelector('[data-panel="'+toolRequest.panel+'"]')
    if(panel){
      panel.open=true
      panel.querySelector('summary')?.focus()
      panel.scrollIntoView({block:'nearest'})
    }
  },[toolRequest])
  const base='/sphere/workspace/projects/'+project.id+'?'
  return <section ref={tools} aria-label="Workshop tools" className="space-y-2">{onTarget&&<WorkshopDestination workspace={workspace} selection={selection} onTarget={onTarget} disabled={disabled}/>}{draftNotice&&<p role="status">{draftNotice}</p>}
    <details data-panel="pipeline" className="workspace-card p-3"><summary>Project pipelines</summary>
      <p>Start both pipelines with <Link to={base+'tab=project-chat&channel=branding&designBranch=guidelines&workView=pipeline'}>Brand guidelines</Link>.</p>
      <p><strong>Website</strong> · <Link to={base+'tab=website-work&websiteView=structure&workView=pipeline'}>Site structure</Link> → Page keywords → Copy → Design → WordPress → SEO and publication</p>
      <p><strong>Marketing</strong> · <Link to={base+'tab=marketing-work&workView=pipeline'}>Campaigns and calendar</Link> → Copy → Creative → Delivery and results</p>
    </details>
    <details data-panel="content" className="workspace-card p-3"><summary>Import copy and keyword sheets</summary>
      <ContentImportReview org={project.organization_id} project={project.id} engagement={engagement?.id}/>
    </details>
    <details data-panel="pages" className="workspace-card p-3" onToggle={e=>{if(e.currentTarget.open)setResearchOpened(true)}}><summary>Website pages · keywords, design and WordPress</summary>
      {researchOpened&&<PageTools project={project}/>}
    </details>
    <details data-panel="creative" className="workspace-card p-3" onToggle={e=>{if(e.currentTarget.open)setCreatives(true)}}><summary>Marketing creatives</summary>
      {creatives&&<ProjectCreativeLibrary workspace={workspace} actorId={actorId} signal={signal}/>}
    </details>
    <details data-panel="connections" className="workspace-card p-3" onToggle={e=>{if(e.currentTarget.open)setConnectors(true)}}><summary>Project connections</summary>
      {connectors&&<WebsiteConnectors workspace={workspace} organizationId={activeOrganizationId} actorId={actorId} membership={activeMembership} signal={signal} onLockChange={onLockChange}/>}
    </details>
  </section>
}

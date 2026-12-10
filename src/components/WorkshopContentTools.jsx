import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import ContentImportReview from './ContentImportReview.jsx'
import WebsitePageResearch from './WebsitePageResearch.jsx'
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
    {page&&<><WebsitePageResearch key={page.id} project={project} page={page}/>
      <nav aria-label="Selected page tools" className="flex flex-wrap gap-3">{[['keywords','Review keyword assignments'],['content','Review written content'],['design','Open Page design']].map(([area,label])=><Link key={area} to={pageWorkspacePath(project.id,page.id,area)}>{label}</Link>)}</nav></>}
  </div>
}

export default function WorkshopContentTools({workspace}) {
  const {project,engagement}=workspace
  const [researchOpened,setResearchOpened]=useState(false)
  const base='/sphere/workspace/projects/'+project.id+'?'
  return <section aria-label="Workshop tools" className="space-y-2">
    <details className="workspace-card p-3"><summary>Project pipelines</summary>
      <p>Start both pipelines with <Link to={base+'tab=project-chat&channel=branding&designBranch=guidelines&workView=pipeline'}>Brand guidelines</Link>.</p>
      <p><strong>Website</strong> · <Link to={base+'tab=website-work&websiteView=structure&workView=pipeline'}>Site structure</Link> → Page keywords → Copy → Design → WordPress → SEO and publication</p>
      <p><strong>Marketing</strong> · <Link to={base+'tab=marketing-work&workView=pipeline'}>Campaigns and calendar</Link> → Copy → Creative → Delivery and results</p>
    </details>
    <details className="workspace-card p-3"><summary>Import copy and keyword sheets</summary>
      <ContentImportReview org={project.organization_id} project={project.id} engagement={engagement?.id}/>
    </details>
    <details className="workspace-card p-3" onToggle={e=>{if(e.currentTarget.open)setResearchOpened(true)}}><summary>Research page keywords and competitors</summary>
      {researchOpened&&<PageTools project={project}/>}
    </details>
  </section>
}

import {useEffect,useMemo,useState} from 'react'
import DesignSourceAssignment from './DesignSourceAssignment.jsx'
import {supabase} from '../lib/supabase.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {useAuth} from '../context/AuthContext.jsx'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import WebsiteDesignDraft from './WebsiteDesignDraft.jsx'
import WebsiteImagePlacements from './WebsiteImagePlacements.jsx'
import WebsiteNativeDesignPreview from './WebsiteNativeDesignPreview.jsx'
import WebsiteDesignEditor from './WebsiteDesignEditor.jsx'
import {SearchConsolePage} from './SearchConsole.jsx'
import WebsiteDesignStudio from './WebsiteDesignStudio.jsx'
import WebsiteFigmaBuild from './WebsiteFigmaBuild.jsx'

function NativeDraftReview({project,page,row,designOnly}) {
 const [reviewed,setReviewed]=useState(null)
 const hasPhotos=row.evidence.design.proposal.media.some(m=>m.kind==='photo_placement')
 return <>
  {hasPhotos ? <WebsiteImagePlacements project={project} page={page} row={row} onPlacementsChange={setReviewed}/> : <WebsiteNativeDesignPreview proposal={row.evidence.design.proposal}/>}
  {!designOnly&&<WebsiteDesignDraft project={project} page={page} row={row} reviewedPlacements={hasPhotos?reviewed:[]}/>}
 </>
}
export default function WebsitePageDesign({project,page,onContentChange,renderDesign=true,designOnly=false,initialSection}){
 const [showHistory,setShowHistory]=useState(Boolean(initialSection))
 const {user}=useAuth(),[sources,setSources]=useState(null),[rows,setRows]=useState([]),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
 const [editing,setEditing]=useState(false)
 const [approvedCopies,setApprovedCopies]=useState([]),[copyId,setCopyId]=useState(()=>new URLSearchParams(globalThis.location?.search||'').get('contentVersion')||'')
 const [sourceCopy,setSourceCopy]=useState(null)
 const approvedCopy=approvedCopies.find(copy=>copy.version_id===copyId)
 useEffect(()=>{
   let active=true
   if(approvedCopy) supabase.rpc('work_content_version',{p_org:project.organization_id,p_project:project.id,p_id:approvedCopy.version_id}).then(({data,error})=>{
     if(active)setSourceCopy(error||data?.id!==approvedCopy.version_id?{id:approvedCopy.version_id,error:'Approved wording could not be reopened.'}:data)
   }).catch(()=>{if(active)setSourceCopy({id:approvedCopy.version_id,error:'Approved wording could not be reopened.'})})
   return()=>{active=false}
 },[approvedCopy,project.id,project.organization_id])
 const selectionKey=['anka:design-section',user?.id,project.organization_id,project.id,page.id].join(':')
 const [activeSection,setActiveSection]=useState(()=>{try{return initialSection||sessionStorage.getItem(selectionKey)||''}catch{return initialSection||''}})
 function selectSection(key){setActiveSection(key);try{sessionStorage.setItem(selectionKey,key)}catch{/* Selection still survives within this page. */}}
 const [boardId,setBoardId]=useState(''),[researchId,setResearchId]=useState(''),[cardId,setCardId]=useState(''),[figma,setFigma]=useState(''),[useFigma,setUseFigma]=useState(false)
 const scope=useMemo(()=>({organizationId:project.organization_id,projectId:project.id,channel:'website'}),[project.organization_id,project.id])
 useEffect(()=>{let active=true;setSources(null);setRows([]);setError('')
  const args={p_org:project.organization_id,p_project:project.id,p_page:page.id}
  Promise.all([supabase.rpc('website_page_design_sources',args),supabase.rpc('read_website_page_design',args),supabase.rpc('website_page_content_state',{...args,p_version:null})]).then(([a,b,c])=>{
   if(!active)return;if(a.error||b.error)throw Error(a.error?.message||b.error.message)
   const {cards,boards,research}=a.data
   const eligibleResearch=research.filter(r=>r.evidence?.research?.status==='pending_review')
   setSources(a.data);setRows(b.data||[]);setApprovedCopies(c.error?[]:c.data?.approved||[])
   setCardId(previous=>cards.some(c=>c.id===previous)?previous:cards.length===1?cards[0].id:'')
   setResearchId(previous=>eligibleResearch.some(r=>r.id===previous)?previous:eligibleResearch.length===1?eligibleResearch[0].id:'')
   setBoardId(previous=>boards.some(b=>b.version_id===previous)?previous:boards.length===1?boards[0].version_id:'')
  }).catch(e=>{if(active)setError(e.message)});return()=>{active=false}
 },[project.organization_id,project.id,page.id,refresh])
 const board=sources?.boards.find(b=>b.version_id===boardId),research=sources?.research.find(r=>r.id===researchId)
 let file='',node='';try{const u=new URL(figma);if(u.hostname==='www.figma.com'&&u.protocol==='https:'){file=u.pathname.split('/')[2];node=(u.searchParams.get('node-id')||'').replace('-',':')}}catch{}
 const input={...(copyId?{content_version_id:copyId}:{}),kind:'page_design',page_id:page.id,expected_revision:page.revision,work_item_id:cardId,board_version_id:boardId,approval_id:board?.approval_id,research_reply_id:researchId,...(useFigma?{figma_file_key:file,figma_node_id:node}:{})}
 const current=rows.find(r=>r.evidence?.design?.proposal)
 useEffect(()=>{
  if(onContentChange)onContentChange({row:current||null,loading:!sources&&!error,error})
 },[current,sources,error,onContentChange])
 const history=rows.filter(r=>r.id!==current?.id)
 function design(r){return <article key={r.id} className="space-y-2">
   <h5>{r.evidence?.design?.proposal?.content?.title||'Design request'}</h5>
   {r.evidence?.design?.proposal?<><details><summary>Review page brief and section copy</summary>
    <p>{r.evidence.design.proposal.brief.rationale}</p>
    <ol>{r.evidence.design.proposal.content.sections.map(s=><li key={s.key}><strong>{s.heading}</strong>{s.paragraphs.map((p,i)=><p key={i}>{p}</p>)}</li>)}</ol>
    </details>
    <p>{r.evidence.design.version?.origin==='manual'?'Manual edit':'Anka proposal'} · Version {r.id.slice(0,8)}{r.evidence.design.version?.protected_sections?.length?' · '+r.evidence.design.version.protected_sections.length+' protected sections':''}</p>
    <details><summary>Edit sections visually</summary><WebsiteDesignEditor key={r.id} project={project} page={page} row={r} onDirtyChange={setEditing} onSaved={()=>setRefresh(n=>n+1)}/></details>
    {editing?<p>Save or discard the manual edit before reviewing or executing a saved version.</p>:<NativeDraftReview designOnly={designOnly} key={r.id+r.evidence.design.payload_checksum} project={project} page={page} row={r}/>}
   </>:<p>{r.body}</p>}
   <details><summary>Design record</summary><p>{r.created_at}</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(r,null,2)}</pre></details>
  </article>}
 const inputs=sources&&<>
   <label className="block">Approved page wording<select value={copyId} onChange={e=>setCopyId(e.target.value)}><option value="">No approved Content source selected</option>{approvedCopies.map(c=><option key={c.version_id} value={c.version_id}>{c.title} · v{c.version}</option>)}</select></label>
   {approvedCopy&&sourceCopy?.id===copyId&&<details open><summary>Approved wording for this design</summary>{sourceCopy.error?<p role="alert">{sourceCopy.error}</p>:<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{sourceCopy.body}</p>}</details>}{copyId&&<p>Exact Content version: {copyId}. Saved output must retain every nonempty line of approved wording verbatim; incompatible output fails validation.</p>}
   {!sources.cards.length&&<p>Link a Work card to this page to start its design.</p>}
   {!sources.research.some(r=>r.evidence?.research?.status==='pending_review')&&<p>Run page research on this card to give the design a research source.</p>}
   {!sources.boards.length&&<p>Approve a mood board in Branding &amp; Design to use it here.</p>}
   <label className="block">Existing page card<select aria-label="Existing page card" className="block w-full" value={cardId} onChange={e=>setCardId(e.target.value)}><option value="">Choose card</option>{sources.cards.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
   <label className="block">Saved research<select aria-label="Saved research" className="block w-full" value={researchId} onChange={e=>setResearchId(e.target.value)}><option value="">Choose research</option>{sources.research.filter(r=>r.evidence?.research?.status==='pending_review').map(r=><option key={r.id} value={r.id}>{r.created_at} · Pending review</option>)}</select></label>
   <label className="block">Approved mood board<select aria-label="Approved mood board" className="block w-full" value={boardId} onChange={e=>setBoardId(e.target.value)}><option value="">Choose approved version</option>{sources.boards.map(b=><option key={b.version_id} value={b.version_id}>{b.title} · v{b.version}</option>)}</select></label>
   {board&&<p>{board.approval}</p>}
   <label className="block"><input type="checkbox" checked={useFigma} onChange={e=>setUseFigma(e.target.checked)}/> Include a verified Figma frame</label>
   {useFigma&&<label className="block">Approved Figma frame link<input className="block w-full" value={figma} onChange={e=>setFigma(e.target.value)} placeholder="Paste the saved board frame link"/></label>}
   {board&&research&&cardId&&(!useFigma||(/^[A-Za-z0-9]{10,80}$/.test(file)&&/^\d+:\d+$/.test(node)))&&user?.id&&<ProjectSharedAiAction key={JSON.stringify(input)} scope={scope} actorId={user.id} input={input} requestKey={'page-design:'+JSON.stringify(input)} initialPrompt="Prepare a homepage or page design for this page using the approved mood board and saved research. Match the approved colors and typography. Include desktop and mobile layouts and identify any photography awaiting approval." requestLabel="Prepare a design for review using this page’s approved mood board and saved research." onAnswer={()=>setRefresh(n=>n+1)}/>}
  </>
 if(!renderDesign)return null
 return <section className="website-page-research workspace-card p-3 space-y-3" aria-label="Page design and WordPress">
  <p>{page.url} · Page revision {page.revision}</p>
  <nav><a href={pageWorkspacePath(project.id,page.id,'content')}>Back to this page’s Content</a> · <a href={pageWorkspacePath(project.id,page.id,'onpage')}>Continue to on-page SEO</a></nav>
  <DesignSourceAssignment projectId={project.id} kind="page" sourceId={page.id}/>
  <WebsiteFigmaBuild key={page.id+":"+copyId} project={project} pages={[page]} requestedCopy={copyId}/>
  {(current||history.length>0)&&<details open={showHistory} onToggle={e=>setShowHistory(e.currentTarget.open)}>
  <summary>Previously saved Anka designs</summary>
  {showHistory&&<div>
  <details><summary>This page’s targets and Search Console evidence</summary>
   <ul>{(page.targets||[]).map((target,index)=><li key={index}>{target.query} · {target.role}</li>)}</ul>
   <SearchConsolePage project={project} page={page}/>
  </details>
  <p><a href={'?tab=project-chat&workView=pipeline&pipelineService=branding&channel=branding&designBranch=guidelines'}>Saved brand guidelines</a></p>
  {error&&<p role="alert">{error}</p>}
  {!sources&&!error&&<p>Loading page workflow…</p>}
  {!current&&sources&&<p>No saved design for this page. Choose its sources below to prepare a first review version.</p>}
  {current?<>
   <WebsiteDesignStudio key={current.id} project={project} page={page} row={current} initialSection={activeSection} onSectionChange={selectSection} onSaved={()=>setRefresh(n=>n+1)}/>
   {!editing&&<details open={copyId?true:undefined}><summary>Start another design</summary>{inputs}</details>}
  </>:inputs}
  {history.length>0&&<details><summary>Earlier design versions ({history.length})</summary>{history.map(design)}</details>}
  </div>}</details>}
 </section>
}


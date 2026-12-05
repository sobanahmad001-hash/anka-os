import {useEffect,useMemo,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import WebsiteDesignDraft from './WebsiteDesignDraft.jsx'

export default function WebsitePageDesign({project,page}){
 const {user}=useAuth(),[sources,setSources]=useState(null),[rows,setRows]=useState([]),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
 const [boardId,setBoardId]=useState(''),[researchId,setResearchId]=useState(''),[cardId,setCardId]=useState(''),[figma,setFigma]=useState('')
 const scope=useMemo(()=>({organizationId:project.organization_id,projectId:project.id,channel:'website'}),[project.organization_id,project.id])
 useEffect(()=>{let active=true;setSources(null);setRows([]);setError('')
  const args={p_org:project.organization_id,p_project:project.id,p_page:page.id}
  Promise.all([supabase.rpc('website_page_design_sources',args),supabase.rpc('read_website_page_design',args)]).then(([a,b])=>{
   if(!active)return;if(a.error||b.error)throw Error(a.error?.message||b.error.message)
   setSources(a.data);setRows(b.data||[]);setCardId(a.data.cards.length===1?a.data.cards[0].id:'')
  }).catch(e=>{if(active)setError(e.message)});return()=>{active=false}
 },[project.organization_id,project.id,page.id,refresh])
 const board=sources?.boards.find(b=>b.version_id===boardId),research=sources?.research.find(r=>r.id===researchId)
 let file='',node='';try{const u=new URL(figma);if(u.hostname==='www.figma.com'&&u.protocol==='https:'){file=u.pathname.split('/')[2];node=(u.searchParams.get('node-id')||'').replace('-',':')}}catch{}
 const input={kind:'page_design',page_id:page.id,expected_revision:page.revision,work_item_id:cardId,board_version_id:boardId,approval_id:board?.approval_id,research_reply_id:researchId,figma_file_key:file,figma_node_id:node}
 return <section className="website-page-research workspace-card p-3 space-y-3" aria-label="Website design chat">
  <h4>Website chat · Page design</h4><p>Reuse saved research and an approved mood board to create a page brief and desktop/mobile design proposal. The proposal stays on this page for review.</p>
  {error&&<p role="alert">{error}</p>}
  {sources&&<>
   <label className="block">Existing page card<select aria-label="Existing page card" className="block w-full" value={cardId} onChange={e=>setCardId(e.target.value)}><option value="">Choose card</option>{sources.cards.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
   <label className="block">Saved research<select aria-label="Saved research" className="block w-full" value={researchId} onChange={e=>setResearchId(e.target.value)}><option value="">Choose research</option>{sources.research.filter(r=>r.evidence?.research?.status==='pending_review').map(r=><option key={r.id} value={r.id}>{r.created_at} · Pending review</option>)}</select></label>
   <label className="block">Approved mood board<select aria-label="Approved mood board" className="block w-full" value={boardId} onChange={e=>setBoardId(e.target.value)}><option value="">Choose approved version</option>{sources.boards.map(b=><option key={b.version_id} value={b.version_id}>{b.title} · v{b.version}</option>)}</select></label>
   {board&&<p>{board.approval}</p>}
   <label className="block">Approved Figma frame link<input className="block w-full" value={figma} onChange={e=>setFigma(e.target.value)} placeholder="Paste the saved board frame link"/></label>
   {board&&research&&cardId&&file&&node&&user?.id&&<ProjectSharedAiAction key={[page.id,boardId,researchId,figma].join(':')} scope={scope} actorId={user.id} input={input} requestKey={'page-design:'+page.id} requestLabel="Ask Anka to design this page using the selected saved sources. No new searches will run." onAnswer={()=>setRefresh(n=>n+1)}/>}
  </>}
  {rows.map(r=><article key={r.id} className="space-y-2">
   <h5>App-native page design · {r.evidence?.design?.status==='pending_review'?'Pending review':'Failed validation'}</h5><p>{r.created_at}</p><p>{r.body}</p>
   {r.evidence?.design?.proposal&&<>
    <h6>{r.evidence.design.proposal.content.title}</h6><p>{r.evidence.design.proposal.brief.rationale}</p>
    <ol>{r.evidence.design.proposal.content.sections.map(s=><li key={s.key}><strong>{s.heading}</strong>{s.paragraphs.map((p,i)=><p key={i}>{p}</p>)}</li>)}</ol>
    <details><summary>Exact saved design and source receipt</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(r,null,2)}</pre></details>
    <WebsiteDesignDraft project={project} page={page} row={r}/>
   </>}
  </article>)}
 </section>
}

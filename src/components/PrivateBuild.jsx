import {useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase.js'
import {executeBuild} from '../data/privateBuild.js'
import {runWidths,safePreview} from '../data/draftReview.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'

const labels={running:'Build in progress',paused:'Resume the interrupted step',issues:'Check layout findings',review:'Review the private draft',engineering:'Needs engineering review'}
const fields={intent:'Primary keyword and search intent',links:'CTA destinations or approved link map',rights:'Asset usage approval reference',backup:'Verified backup and restore reference',reference:'Motion reference and additional breakpoints, or static layout'}
function Findings({report}){
 if(!report?.length)return null
 return <details><summary>{report.length} sizes · {report.reduce((n,r)=>n+r.issues,0)} issues · {report.reduce((n,r)=>n+r.warnings,0)} warnings</summary>
 {report.map(r=><p key={r.width}>{r.width}px · {r.issues} issues · {r.warnings} warnings {r.detail}</p>)}
 <p>These layout checks exclude theme scripts, forms and motion. Compare the private site with Figma before accepting.</p></details>
}
export function BuildQueue({project,pages}){
 const [items,setItems]=useState(null)
 useEffect(()=>{
  let active=true
  supabase.rpc('sphere_private_build',{p_project:project,p_action:'list'}).then(({data,error})=>{
   if(active)setItems(error||!Array.isArray(data)?false:data)
  }).catch(()=>{if(active)setItems(false)})
  return()=>{active=false}
 },[project,pages])
 const waiting=pages.filter(p=>p.delivery?.stage==='prerequisite').length
 if(!items?.length)return <details className="sd-section"><summary>Private builds · {items===null?'Checking…':items===false?'Status unavailable':'No runs yet'}</summary>
  {waiting>0&&<p>{waiting} pages waiting on prerequisites. Resolve shared blockers in Project Work first.</p>}
  <p>HomeSentra pilot · Open a saved Figma build with a current WordPress connection. The owner can check approved inputs and start a private run. Publication requires separate authorization.</p>
 </details>
 return <section className="sd-section" aria-label="Private draft runs"><h3>Private draft runs</h3>
 {items.map(item=>{
  const page=pages.find(p=>p.id===item.page)
  if(!page)return null
  const stale=!item.current||page.delivery?.stage==='prerequisite'||!page.delivery?.approved
  return <article key={item.version}>
   <strong>{page.title} · {stale?'Recheck approvals':labels[item.stage]}</strong>
   <p>{item.revision?'Revision '+item.revision+' · ':''}Attempt {item.attempts} of 3 · {new Date(item.updated).toLocaleString()}</p>
   <Findings report={item.report}/>
   <a href={pageWorkspacePath(project,item.page,'design')}>Open assignment</a> · <a href={'#delivery-'+item.page}>Review delivery</a>
  </article>
 })}</section>
}

export default function PrivateBuild({project,page,row,approval,canApprove,approve,call,run,busy,setPreview,setMessage,onChanged}){
 const [snapshot,show]=useState(null),[job,setJob]=useState(null)
 const controller=useRef(null),lock=useRef(false)
 useEffect(()=>()=>controller.current?.abort(),[])
 const rpc=async(action,extra={})=>{
  const {data,error}=await supabase.rpc('sphere_private_build',{p_project:project.id,p_page:page.id,p_version:row.id,p_action:action,...extra})
  if(error)throw Error(error.message)
  return data
 }
 async function inspect(){
  const {stage,brief,report,attempts,revision_id,...inputs}=await rpc('inspect')
  show(inputs);setJob({stage,brief,report,attempts,revision_id})
 }
 async function start(brief){
  if(lock.current)return
  lock.current=true
  const abort=new AbortController(),lease=crypto.randomUUID()
  controller.current=abort
  let claimed=false
  try{
   const approved=approval||await approve(false)
   const checkpoint=async(action,input)=>{
    abort.signal.throwIfAborted()
    const state=await rpc(action,{p_approval:approved.id,p_lease:lease,p_input:action==='claim'?{brief,inputs:snapshot}:input})
    claimed=true
    setJob({...state,brief})
    return state
   }
   const result=await executeBuild({version:row.id,checksum:row.evidence.checksum,checkpoint,
     call:(action,extra)=>{abort.signal.throwIfAborted();return call(action,{...extra,approval_id:approved.id})},
     progress:setMessage,check:p=>runWidths(safePreview(p.html,p.origin),abort.signal,w=>setMessage('Checking '+w+'px…'))})
   setPreview(result.preview||null)
   setMessage(labels[result.job.stage]+'. Publication remains separate.')
  }catch(e){
   if(claimed)await rpc('pause',{p_lease:lease}).catch(()=>{})
   if(!abort.signal.aborted)await inspect().catch(()=>{})
   throw e
  }finally{
   lock.current=false
   if(!approval&&!abort.signal.aborted)await onChanged()
  }
 }
 function exportJob(){
  const packet={schema:'sphere.motion.review.v1',project:project.id,page:page.id,version:row.id,
   checksum:row.evidence.checksum,desktop:snapshot.desktop,mobile:snapshot.mobile,reference:job.brief.reference,
   findings:job.report||[],frames:row.evidence.build.frames}
  const data=new Blob([JSON.stringify(packet)],{type:'application/json'})
  if(data.size>180000){setMessage('This source needs a scoped engineering review. Use the assignment link.');return}
  const link=document.createElement('a')
  link.href=URL.createObjectURL(data);link.download='motion-'+row.id+'.json'
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 const stopped=['review','engineering'].includes(job?.stage)||job?.attempts>=3
 return <section className="sd-section" style={{overflowWrap:'anywhere'}} aria-label="HomeSentra pilot">
  <h4>Private build and layout checks</h4>
  <p>Keep this page open during the run. A retry uses the same request and original draft revision.</p>
  <button type="button" disabled={busy} onClick={()=>run(inspect)}>Check approved inputs</button>
  {snapshot&&<>
   <p>Draft #{snapshot.post_id} · {snapshot.origin} · Frames {snapshot.desktop} / {snapshot.mobile}</p>
   <details><summary>Copy, design and SEO versions</summary>
    <p>{snapshot.copy} · {snapshot.design} · {snapshot.seo}</p>
    <p>{snapshot.fields.title} · {snapshot.fields.description} · {snapshot.fields.canonical}</p>
    <p>{String(snapshot.keywords||'')}</p>
   </details>
   {job.stage&&<p role="status">{labels[job.stage]} · Attempt {job.attempts} of 3 {job.revision_id?'· Revision '+job.revision_id:''}</p>}
   <Findings report={job.report}/>
   {job.brief&&<details><summary>Reviewed handoff</summary>{Object.entries(fields).map(([key,title])=><p key={key}>{title} · {job.brief[key]}</p>)}</details>}
   {job.stage==='engineering'&&<details open><summary>Supervised code review</summary><p>Open this assignment in ChatGPT for a code change. Use isolated staging and return visual comparisons and recordings here.</p>
    <button type="button" onClick={exportJob}>Download approved source for private Codex review</button>
    <textarea readOnly aria-label="Coding handoff"  rows={6} value={['Review the private build. Do not publish.',pageWorkspacePath(project.id,page.id,'design'),'Saved source '+row.id,'Frames '+snapshot.desktop+' / '+snapshot.mobile,job.brief.reference,...(job.report||[]).map(r=>r.width+'px '+r.detail)].join('\n')}/></details>}
   {!stopped&&(job.stage?<button type="button" disabled={busy||!approval} onClick={()=>run(()=>start(job.brief))}>Resume private run</button>:
    <form onSubmit={event=>{
     event.preventDefault();event.stopPropagation()
     const data=Object.fromEntries(new FormData(event.currentTarget))
     run(()=>start({...data,confirmed:true}))
    }}>
     <p>Use existing assignment references. Leave out passwords and access tokens.</p>
     {Object.entries(fields).map(([key,label])=><label key={key}>{label}<input name={key} required maxLength={800} defaultValue={key==='intent'?String(snapshot.keywords||''):''}/></label>)}
     <label>Interaction review<select name="motion" required defaultValue=""><option value="">Choose</option><option value="static">No custom effects required</option><option value="custom">Route effects to engineering before writing</option></select></label>
     <label><input type="checkbox" required/> I checked the destination, theme, renderer, recovery copy and input references.</label>
     <button disabled={busy||(!approval&&!canApprove)}>{approval?'Start private run':'Approve for draft and start private run'}</button>
    </form>)}
  </>}
 </section>
}

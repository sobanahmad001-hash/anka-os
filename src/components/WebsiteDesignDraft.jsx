import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import WebsiteDesignExecution from './WebsiteDesignExecution.jsx'

export default function WebsiteDesignDraft({project,page,row}) {
 const {user}=useAuth()
 const [data,setData]=useState(null),[desktop,setDesktop]=useState(''),[mobile,setMobile]=useState('')
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0)
 const [request]=useState(()=>crypto.randomUUID())
 useEffect(()=>{let active=true;setData(null);setError('')
  supabase.rpc('read_website_design_draft',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_reply:row.id}).then(({data,error})=>{
   if(!active)return
   if(error){setError(error.message);return}
   setData(data)
  });return()=>{active=false}
 },[project.organization_id,project.id,page.id,row.id,refresh])
 async function approve(){setBusy(true);setError('')
  try {
   const {error}=await supabase.rpc('approve_website_design_draft',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_reply:row.id,p_request:request,p_checksum:row.evidence.design.payload_checksum,p_desktop_url:desktop,p_mobile_url:mobile})
   if(error)throw error
   setRefresh(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section aria-label="WordPress draft approval" className="border p-3 space-y-2">
  <h6>WordPress draft handoff</h6>
  <p>Approve this exact saved proposal and its attached desktop/mobile frames for an editable WordPress draft.</p>
  {error&&<p role="alert">{error}</p>}
  {data?.approvals?.map(a=><article key={a.id}>
   <strong>Approved for draft execution</strong><p>{a.approved_at}</p>
   <p><a href={a.desktop_url} target="_blank" rel="noreferrer">Approved desktop</a> · <a href={a.mobile_url} target="_blank" rel="noreferrer">Approved mobile</a></p>
   <p>Approval {a.id} · Saved design {a.reply_id}</p>
   <p>Draft execution and rendered verification are separate. This receipt does not mean WordPress has been updated.</p>
   {user?.id===project.owner_id&&<WebsiteDesignExecution key={a.id} project={project} page={page} row={row} approval={a} actorId={user.id}/>}
  </article>)}
  {data&&!data.approvals.length&&user?.id===project.owner_id&&<>
   <label className="block">Desktop frame<select aria-label="Desktop frame" className="block w-full" value={desktop} onChange={e=>setDesktop(e.target.value)} disabled={busy}><option value="">Choose attached desktop frame</option>{data.frames.map(url=><option key={url} value={url}>{url}</option>)}</select></label>
   <label className="block">Mobile frame<select aria-label="Mobile frame" className="block w-full" value={mobile} onChange={e=>setMobile(e.target.value)} disabled={busy}><option value="">Choose attached mobile frame</option>{data.frames.map(url=><option key={url} value={url}>{url}</option>)}</select></label>
   <button className="workspace-button" disabled={busy||!desktop||!mobile||desktop===mobile} onClick={approve}>Approve saved design for WordPress draft</button>
  </>}
  <p>The public homepage stays unchanged. Earlier designs and reviews are preserved.</p>
 </section>
}


import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import WebsiteDesignExecution from './WebsiteDesignExecution.jsx'
import WebsiteDesignPublication from './WebsiteDesignPublication.jsx'

export default function WebsiteDesignDraft({project,page,row,reviewedPlacements}) {
 const {user}=useAuth()
 const native=row.evidence.design.sources?.moodboard?.source_mode==='native'
 const [desktopReviewed,setDesktopReviewed]=useState(false)
 const [mobileReviewed,setMobileReviewed]=useState(false)
 const [data,setData]=useState(null),[desktop,setDesktop]=useState(''),[mobile,setMobile]=useState('')
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0)
 const reviewedIdentity=JSON.stringify(reviewedPlacements)
 const [request,setRequest]=useState(()=>crypto.randomUUID())
 useEffect(()=>{setDesktopReviewed(false);setMobileReviewed(false);setRequest(crypto.randomUUID())},[project.id,page.id,row.id,reviewedIdentity])
 useEffect(()=>{let active=true;setData(null);setError('')
  supabase.rpc('read_website_design_draft',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_reply:row.id}).then(({data,error})=>{
   if(!active)return
   if(error){setError(error.message);return}
   setData(data)
  });return()=>{active=false}
 },[project.organization_id,project.id,page.id,row.id,refresh])
 async function approve(){setBusy(true);setError('')
  try {
   const args={p_org:project.organization_id,p_project:project.id,p_page:page.id,p_reply:row.id,p_request:request,p_checksum:row.evidence.design.payload_checksum}
   const {error}=native
     ? await supabase.rpc('approve_native_website_design_draft',{...args,p_renderer_version:'anka-native-desktop-mobile-v1',p_reviewed_placements:reviewedPlacements})
     : await supabase.rpc('approve_website_design_draft',{...args,p_desktop_url:desktop,p_mobile_url:mobile})
   if(error)throw error
   setRequest(crypto.randomUUID());setRefresh(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const sameImages=a=>!native||JSON.stringify(a.image_manifest)===reviewedIdentity
 const currentApproval=data?.approvals?.some(a=>sameImages(a)&&a.approved_by===user?.id && Date.parse(a.approved_at)>Date.now()-86400000)
 return <section aria-label="WordPress draft approval" className="border p-3 space-y-2">
  <p>Execute saved version {row.id.slice(0,8)} as a WordPress draft. Public publication is not supported by this draft receiver.</p>
  <h6>{data?.approvals?.length?'WordPress draft':'Review design'}</h6>
  {error&&<p role="alert">{error}</p>}
  {data?.approvals?.map(a=><article key={a.id}>
   <strong>Approved for draft execution</strong>
   {a.review_mode==='native'?<p>Desktop and mobile preview approved</p>:<p><a href={a.desktop_url} target="_blank" rel="noreferrer">Approved desktop</a> · <a href={a.mobile_url} target="_blank" rel="noreferrer">Approved mobile</a></p>}
   <details><summary>Approval details</summary><p>{a.approved_at}</p><p>Approval {a.id} · Saved design {a.reply_id}</p></details>
   {sameImages(a)&&a.approved_by===user?.id&&Date.parse(a.approved_at)>Date.now()-86400000&&user?.id===project.owner_id&&<WebsiteDesignExecution key={a.id} project={project} page={page} row={row} approval={a} actorId={user.id}/>}
   {native&&data.approvals.find(item=>sameImages(item)&&item.approved_by===user?.id)?.id===a.id&&user?.id===project.owner_id&&<WebsiteDesignPublication key={'publish:'+a.id} project={project} page={page} row={row} approval={a} actorId={user.id}/>}
  </article>)}
  {data&&!currentApproval&&user?.id===project.owner_id&&<>
   {native?<fieldset disabled={busy}><legend>Review this saved preview</legend>
    <label className="block"><input type="checkbox" checked={desktopReviewed} onChange={e=>setDesktopReviewed(e.target.checked)}/> I reviewed the desktop layout</label>
    <label className="block"><input type="checkbox" checked={mobileReviewed} onChange={e=>setMobileReviewed(e.target.checked)}/> I reviewed the mobile layout</label>
   </fieldset>:<><label className="block">Desktop frame<select aria-label="Desktop frame" className="block w-full" value={desktop} onChange={e=>setDesktop(e.target.value)} disabled={busy}><option value="">Choose attached desktop frame</option>{data.frames.map(url=><option key={url} value={url}>{url}</option>)}</select></label>
   <label className="block">Mobile frame<select aria-label="Mobile frame" className="block w-full" value={mobile} onChange={e=>setMobile(e.target.value)} disabled={busy}><option value="">Choose attached mobile frame</option>{data.frames.map(url=><option key={url} value={url}>{url}</option>)}</select></label>
   </>}
   <button className="workspace-button" disabled={busy||(native?(!desktopReviewed||!mobileReviewed||!reviewedPlacements):(!desktop||!mobile||desktop===mobile))} onClick={approve}>Approve saved design for WordPress draft</button>
  </>}
 </section>
}


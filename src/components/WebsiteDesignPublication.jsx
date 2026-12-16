import WordPressFrame from './WebsiteWordPressFrame.jsx'
import {useEffect,useMemo,useState,useRef} from 'react'
import {supabase} from '../lib/supabase.js'
import {createWebsitePublicationRepository} from '../data/websitePublicationRepository.js'

const releaseSteps={
 access_required:'Ask an organization owner or a project manager with access to this WordPress destination to publish.',
 check_destination:'Check the live site and the page’s Work dependencies.',
 hold:'Public release is on hold. Review the hold in Work.',
 client:'Obtain the required client decision for this version.',
 business_approval:'Approve the current copy and any required design on the page’s Work card.',
 private_draft:'Open the saved draft and verify the page’s link to the current WordPress destination in Work.',
 seo:'Save and review the SEO fields for this exact page in Work.',
 qa:'Record the desktop and mobile checks against this private draft in Work.',
 authorization:'Authorize the reviewed package on the page’s Work card.',
 release:'The Work package is authorized. Review the exact live destination below.',
 reconcile:'Reopen the existing publication attempt to check its outcome.',
 verified:'The released page has been verified.',
 verification:'Verify the published page in Work.',
}

// Mount with the saved reply/approval as key. No design content is supplied by this UI.
export default function WebsiteDesignPublication({project,page,row,approval,actorId,figma=false}) {
 const repo=useMemo(()=>createWebsitePublicationRepository(supabase),[])
 const [scope,setScope]=useState(null),[workspace,setWorkspace]=useState(null),[status,setStatus]=useState(null)
 const [targetId,setTargetId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [themeMode,setThemeMode]=useState('retain'),[themePreview,setThemePreview]=useState(null),[impact,setImpact]=useState(false),[viewport,setViewport]=useState('desktop')
 const [desktop,setDesktop]=useState(false),[mobile,setMobile]=useState(false),[evidence,setEvidence]=useState(''),[approved,setApproved]=useState(false),[confirmed,setConfirmed]=useState(false)
 const key=['anka:website-publication:v1',actorId,project.id,page.id,row.id,approval.id].join(':')
 const [pending,setPending]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(key)||'null')}catch{return null}})
 const [review,setReview]=useState(null),[result,setResult]=useState(null)
 const [closing,setClosing]=useState(null)
 const live=useRef(null)
 useEffect(()=>{const controller=new AbortController();live.current=controller
  async function load(){
   const {data,error}=await supabase.rpc(figma?'website_figma_publication_context':'website_design_publication_context',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_reply:row.id})
   if(error)throw Error('Publication requires the project owner and scoped release access.')
   if(controller.signal.aborted)return
   if(data?.page_id!==page.id||data.reply_id!==row.id||data.project_id!==project.id||data.organization_id!==project.organization_id)throw Error('Publication context differs from this saved page')
   const s={organizationId:data.organization_id,projectId:data.project_id,engagementId:data.engagement_id,actorId}
   const [w,d]=await Promise.all([repo.workspace(s,{signal:controller.signal}),repo.designStatus(s,page.id,row.id,{signal:controller.signal})])
   if(controller.signal.aborted)return
   setScope(s);setWorkspace(w);setStatus(d)
  }
  load().catch(e=>{if(!controller.signal.aborted)setError(e.message)})
  return()=>controller.abort()
 },[actorId,page.id,project.id,project.organization_id,repo,row.id,figma])
 const pageUrl=figma?row.evidence.page_url:row.evidence.design.scope.page_url
 const origin=new URL(pageUrl).origin
 const targets=workspace?.targets?.filter(t=>t.current&&t.base_url===origin)||[]
 const source=status?.sources?.find(s=>s.target_id===targetId&&s.proof.manifest.draft_approval_id===approval.id)
 const [releaseCheck,setReleaseCheck]=useState(null),[checkCount,recheck]=useState(0)
 const checkKey=JSON.stringify([actorId,scope?.organizationId,project.id,page.id,targetId,row.id,source?.qa_receipt_id,source?.approval_id,checkCount])
 useEffect(()=>{
  if(!scope||!targetId)return
  let current=true
  supabase.rpc('sphere_wordpress_readiness',{p_project:project.id,p_page:page.id,p_target:targetId})
   .then(({data,error})=>{if(current)setReleaseCheck({key:checkKey,stage:error?null:data})})
   .catch(()=>{if(current)setReleaseCheck({key:checkKey,stage:null})})
  return ()=>{current=false}
 },[scope,project.id,page.id,targetId,checkKey])
 const stage=releaseCheck?.key===checkKey?releaseCheck.stage:undefined
 const options=()=>({signal:live.current.signal})
 async function refresh(){const d=await repo.designStatus(scope,page.id,row.id,options());setStatus(d)}
 function persist(value){sessionStorage.setItem(key,JSON.stringify(value));setPending(value)}
 async function run(fn){if(busy)return;setBusy(true);setError('');try{await fn()}catch(e){if(!live.current.signal.aborted)setError(e.message)}finally{if(!live.current.signal.aborted)setBusy(false)}}
 async function prepare(){
  const request=pending?.action==='prepare'&&pending.targetId===targetId?pending:{action:'prepare',targetId,requestId:crypto.randomUUID()}
  persist(request);await repo.prepareDesign(scope,page.id,row.id,approval.id,targetId,request.requestId,{...options(),figma});await refresh();persist(null)
 }
 async function qa(){const request=pending?.action==='qa'&&pending.sourceId===source.id?pending:{action:'qa',sourceId:source.id,requestId:crypto.randomUUID(),desktop,mobile,evidence};persist(request);await repo.acceptDesignQa(scope,request.sourceId,request.requestId,request.desktop,request.mobile,request.evidence,options());await refresh();persist(null)}
 async function approve(){const request=pending?.action==='approve'&&pending.qaId===source.qa_receipt_id?pending:{action:'approve',qaId:source.qa_receipt_id,requestId:crypto.randomUUID()};persist(request);await repo.approveDesign(scope,request.qaId,request.requestId,approved,options());await refresh();persist(null)}
 async function inspect(){
  const {inventory}=await repo.inventory(scope,targetId,options()),path=source.proof.manifest.page.path
  const post=inventory.posts.find(p=>p.path===path)
  const selected={source_kind:'website_design',source_id:source.id,qa_receipt_id:source.qa_receipt_id,approval_id:source.approval_id,operation:post?'replace':'create',post_id:post?.post_id??null,expected_post_revision:post?.revision??null,expected_post_sha256:post?.sha256??null}
  const replace=figma&&themeMode==='replace'
  if(replace&&(!impact||!themePreview||themePreview.sourceId!==source.id))throw Error('Review the theme preview and all affected pages.')
  const affected=replace?themePreview.affected.map(({post_id,revision,sha256})=>({post_id,revision,sha256})):[]
  const r=await repo.review(scope,targetId,[selected],{mode:replace?'replace':'retain',expected_sha256:inventory.theme_sha256,sitewide_impact_acknowledged:replace&&impact,affected_posts:affected},{...options(),themePreview:replace?themePreview.fingerprint:undefined})
  setReview(r);setConfirmed(false)
 }
 async function publish(){
  const request={action:'publish',requestId:crypto.randomUUID(),reviewId:review.review_id,targetId}
  persist(request)
  const r=await repo.execute(scope,review,request.requestId,{...options(),confirmed});setResult(r);await refresh()
 }
 async function recover(requestId){
  const r=await repo.recover(scope,requestId,options());setResult(r)
  if(r.status==='failed'&&pending?.requestId===requestId){persist(null);setConfirmed(false);setReview(null)}
  await refresh()
 }
 async function closeExpired(requestId){
  const r=await repo.closeExpired(scope,requestId,{...options(),confirmed:closing===requestId})
  setResult(r);setClosing(null);setReview(null);setConfirmed(false)
  if(pending?.requestId===requestId&&r.status==='failed')persist(null)
  await refresh()
 }
 return <section aria-label="Publish approved version" className="border p-3 space-y-2 break-words">
  <h6>Publish approved version</h6>
  <p>Saved version {row.id.slice(0,8)} · {pageUrl}</p>
  <p>Review the saved WordPress draft, approve the page and confirm its live destination.</p>
  {error&&<p role="alert">{error}</p>}
  {workspace&&!targets.length&&<p>This page is limited to drafts until a publication-capable WordPress receiver is installed and separately bound to this project.</p>}
  {!!targets.length&&<label className="block">Publication destination<select className="block w-full" aria-label="Publication destination" value={targetId} disabled={busy||pending?.action==='publish'} onChange={e=>{setTargetId(e.target.value);setReview(null);setThemeMode('retain');setThemePreview(null);setImpact(false);setDesktop(false);setMobile(false);setApproved(false);setConfirmed(false)}}><option value="">Select verified destination</option>{targets.map(t=><option key={t.id} value={t.id}>{t.base_url} · site {t.site_id.slice(0,8)}</option>)}</select></label>}
  {scope&&targetId&&<div><p role="status">{stage===undefined?'Checking WordPress release readiness…':releaseSteps[stage]||'Check this page’s release status in Work.'}</p>
   <button className="workspace-button" disabled={busy||stage===undefined} onClick={()=>recheck(n=>n+1)}>Refresh release status</button></div>}
  {scope&&targetId&&!source&&<button className="workspace-button" disabled={busy} onClick={()=>run(prepare)}>Verify saved draft for publication</button>}
  {source&&<>
   <p>Verified draft {source.proof.manifest.source_draft.post_id} · {source.proof.manifest.page.title}</p>
   <button className="workspace-button" disabled={busy||pending?.action==='publish'} onClick={()=>run(prepare)}>Reverify draft and start a new QA review</button>
   {figma&&<section aria-label="WordPress theme"><label>Site theme<select aria-label="Site theme" value={themeMode} disabled={busy||pending?.action==='publish'} onChange={e=>{setThemeMode(e.target.value);setImpact(false);setReview(null);setConfirmed(false)}}>
    <option value="retain">Keep current theme</option><option value="replace" disabled={!source.proof.manifest.figma_theme}>Use Figma site theme</option></select></label>
    {!source.proof.manifest.figma_theme&&<p>To build a shared site theme, place a group named Header first and a group named Footer last in both the desktop and mobile frames. Put a working navigation link in each Header, then import the revised frames.</p>}
    {themeMode==='replace'&&<><button disabled={busy} onClick={()=>run(async()=>{setThemePreview(null);setImpact(false);setReview(null);const preview=await repo.previewTheme(scope,page.id,row.id,approval.id,targetId,options());setThemePreview({...preview,sourceId:source.id})})}>Preview site theme in WordPress</button>
     {themePreview?.sourceId===source.id&&<><div role="group" aria-label="Theme preview size">{['desktop','mobile'].map(v=><button key={v} aria-pressed={v===viewport} onClick={()=>setViewport(v)}>{v==='desktop'?'Desktop':'Mobile'}</button>)}</div>
      <WordPressFrame html={themePreview.html} width={viewport==='desktop'?1200:390}/>
      <details><summary>Pages and posts using this theme ({themePreview.affected.length})</summary><ul>{themePreview.affected.map(post=><li key={post.post_id}>{post.path}</li>)}</ul></details>
      <label><input type="checkbox" checked={impact} disabled={busy} onChange={e=>{setImpact(e.target.checked);setReview(null);setConfirmed(false)}}/> I reviewed the shared header, footer and layout, and the effect on all {themePreview.affected.length} pages and posts.</label></>}
    </>}
   </section>}
   {!source.qa_receipt_id&&<fieldset disabled={busy}><legend>Publication QA</legend>
    <label className="block"><input type="checkbox" checked={desktop} onChange={e=>setDesktop(e.target.checked)}/> I tested the saved WordPress draft on desktop</label>
    <label className="block"><input type="checkbox" checked={mobile} onChange={e=>setMobile(e.target.checked)}/> I tested the saved WordPress draft on mobile</label>
    <label className="block">Validation evidence<textarea className="block w-full min-h-24" aria-label="Publication QA evidence" maxLength={2000} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
    <button className="workspace-button" disabled={!desktop||!mobile||!evidence.trim()} onClick={()=>run(qa)}>Record publication QA</button>
   </fieldset>}
   {source.qa_receipt_id&&<p>QA recorded {source.qa_created_at}: {source.evidence}</p>}
   {source.qa_receipt_id&&!source.approval_id&&<><label className="block"><input type="checkbox" checked={approved} disabled={busy} onChange={e=>setApproved(e.target.checked)}/> I approve this exact saved design for publication to {source.proof.manifest.origin+source.proof.manifest.page.path}</label><button className="workspace-button" disabled={busy||!approved} onClick={()=>run(approve)}>Approve version for publication</button></>}
   {source.approval_id&&<button className="workspace-button" disabled={busy||pending?.action==='publish'||(themeMode==='replace'&&(!impact||themePreview?.sourceId!==source.id))} onClick={()=>run(inspect)}>Review live destination</button>}
  </>}
  {review&&pending?.action!=='publish'&&<><p>{review.snapshot.pages[0].operation==='replace'?'Replace':'Create'} {review.snapshot.target.origin+review.snapshot.pages[0].path} · WordPress page {review.snapshot.pages[0].post_id??'new'} · saved version {review.snapshot.site_version_id}{review.snapshot.theme_change?.mode==='replace'?' - Activate the reviewed site theme':''}</p><label className="block"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Publish this exact approved version to this public destination now</label><button className="workspace-button" disabled={busy||!confirmed||stage!=='release'} onClick={()=>run(publish)}>Publish approved version</button></>}
  {pending?.action==='publish'&&scope&&<button className="workspace-button" disabled={busy} onClick={()=>run(()=>recover(pending.requestId))}>Reopen publication receipt</button>}
  {result&&<p role="status">{result.phase==='closed_before_admission'?'Closed before WordPress accepted the publication.':('Publication '+result.status)} {result.notice} · {result.request_id}</p>}
  {status?.history?.map(h=><div key={h.request_id}><p>Publication {h.status} · {h.created_at}</p><button className="workspace-button" disabled={busy} onClick={()=>run(()=>recover(h.request_id))}>Reopen saved receipt</button>
   {workspace?.can_close_expired&&h.status==='uncertain'&&Date.now()>=Date.parse(h.created_at)+600000&&
    (closing===h.request_id?<div><p>WordPress must confirm the reviewed site is unchanged and this request never started. Closing it permanently prevents that request from running.</p>
     <button type="button" disabled={busy} onClick={()=>run(()=>closeExpired(h.request_id))}>Confirm closure</button>
     <button type="button" disabled={busy} onClick={()=>setClosing(null)}>Cancel</button></div>:
     <button type="button" disabled={busy} onClick={()=>setClosing(h.request_id)}>Close expired request</button>)}</div>)}
 </section>
}


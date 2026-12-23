import {frameKind,matchPages} from '../../supabase/functions/_shared/sphereDesignIndex.js'
import PrivateBuild from './PrivateBuild.jsx'
import WordPressFrame from './WebsiteWordPressFrame.jsx'
import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import {figmaPreviewDocument,validateFrameMappings} from '../data/figmaWebsiteBuild.js'
import {orderApprovedFigmaCopy} from '../data/figmaCopyLink.js'
import WorkCardAssets from './WorkCardAssets.jsx'
import FigmaPageCopyReview from './FigmaPageCopyReview.jsx'
import FigmaWorkshopMedia,{useWorkshopPhotos} from './FigmaWorkshopMedia.jsx'
import WebsiteDesignPublication from './WebsiteDesignPublication.jsx'
import WebsitePrivateDraftSetup from './WebsitePrivateDraftSetup.jsx'
import FigmaOriginalFrames from './FigmaOriginalFrames.jsx'
import ExternalFigmaDesign from './ExternalFigmaDesign.jsx'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'

function Preview({project,build,onReady}){
 const [mode,setMode]=useState('desktop')
 const images=useWorkshopPhotos(project,build,onReady)
 const host=useRef(null),[available,setAvailable]=useState(1200)
 useEffect(()=>{const observer=new ResizeObserver(entries=>setAvailable(entries[0].contentRect.width));if(host.current)observer.observe(host.current);return()=>observer.disconnect()},[])
 const width=build.source[mode+'_width']||(mode==='mobile'?390:1200),scale=Math.min(1,available/width)
 return <div><div role="group" aria-label="Figma responsive preview">{['desktop','mobile'].map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m==='desktop'?'Desktop':'Mobile'}</button>)}</div>
 <div ref={host} style={{maxWidth:'100%',minHeight: images.preview?624*scale:40,overflow:'hidden',position:'relative'}}>{images.preview?<iframe loading="lazy" title={'Figma '+mode+' converted preview'} sandbox="" srcDoc={figmaPreviewDocument(images.preview,mode)} style={{position:'absolute',transform:'scale('+scale+')',transformOrigin:'top left',width,height:620,border:'1px solid #ccc',background:'white'}}/>:<p role="status">{images.error||'Loading approved images…'}</p>}</div>
 <p>Converted editable layout · {build.executable?'Ready for review':'Execution blocked by unsupported layers'}</p>
 <details open={!build.executable}><summary>Conversion limitations ({build.issues.length})</summary><ul>{build.issues.map((i,k)=><li key={k}><strong>{i.severity==='blocked'?'Blocked':'Review'}</strong> · {i.breakpoint} · {i.node_name} ({i.node_id}): {i.message}</li>)}</ul></details></div>
}

function BatchPreview({project,page,source,onReady}){
 const report=useCallback(ready=>onReady(source.id,ready),[source.id,onReady])
 return <article><h4>{page?.title||page?.path}</h4><Preview project={project} build={source.build} onReady={report}/></article>
}

function CopySelection({project,page,value,onChange,requestedCopy,fileKey,file,mapping,onUseDesign}){
 const hasMapping=!!(mapping.desktop||mapping.mobile)
 const [design,setDesign]=useState(null)
 const [choices,setChoices]=useState(null),[error,setError]=useState('')
 const current=useRef({value,onChange});current.current={value,onChange}
 useEffect(()=>{
  let active=true
  supabase.rpc('website_page_content_state',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:null}).then(({data,error})=>{
   if(!active)return
   if(error||!Array.isArray(data?.approved))throw Error('Approved copy could not be loaded for this page.')
   const teamVersion=data.team_copy_version_id
   const ordered=orderApprovedFigmaCopy(data.approved).filter(row=>!teamVersion||row.version_id===teamVersion)
   if(teamVersion&&!ordered.length)throw Error('The current team copy is awaiting approval. Return to the brief before mapping this page.')
   const selected=current.current.value??(requestedCopy||ordered[0]?.version_id||null)
   if(selected&&!ordered.some(row=>row.version_id===selected))throw Error('The requested copy is no longer approved for this page. Reopen the approved version from Content.')
   const approved=data.team_design
   if(approved){
    if(approved.status==='pending')throw Error('Waiting for the manager to approve the linked design.')
    if(approved.status!=='approved')throw Error('The reviewed design needs a desktop and mobile Figma frame to use this importer.')
    if(approved.file_key!==fileKey)throw Error('The reviewed frames are from a different file. Check the project connection.')
    if(![approved.desktop_id,approved.mobile_id].every(id=>file.frames.some(frame=>frame.id===id)))throw Error('One of the approved frames is unavailable in this file version.')
   }
   setDesign(approved||null)
   setChoices(ordered)
   if(current.current.value!==selected&&!approved&&(hasMapping||selected))current.current.onChange(selected)
  }).catch(e=>{if(active)setError(e.message)})
  return()=>{active=false}
 },[project.organization_id,project.id,page.id,requestedCopy,fileKey,file,hasMapping])
 if(error)return <p role="alert">{error}</p>
 if(!choices)return <p role="status">Loading approved copy choices…</p>
 if(design){
   const selected=mapping.design_version_id===design.version_id&&mapping.desktop===design.desktop_id&&mapping.mobile===design.mobile_id&&value===choices[0]?.version_id
   return <div><p>Reviewed design · Desktop {design.desktop_id} · Mobile {design.mobile_id} · Copy v{choices[0]?.version}</p>
    {selected?<p role="status">Approved frames and wording selected</p>:<button type="button" onClick={()=>onUseDesign(design,choices[0].version_id)}>Use approved frames and copy</button>}</div>
 }
 if(!choices.length)return <p>No linked copy · this page has no approved copy.</p>
 return <label>Approved page copy<select aria-label={(page.title||page.path)+' approved page copy'} value={value||''} onChange={e=>onChange(e.target.value)}>
  {!choices.some(v=>v.version_id===value)&&<option value="">Choose approved copy</option>}
  {choices.map(v=><option key={v.version_id} value={v.version_id}>{v.title} · v{v.version}</option>)}
 </select></label>
}

function SavedBuild({project,page,row,approval,onChanged}){
 const [sourceReady,setSourceReady]=useState(false)
 const [wpPreview,setWpPreview]=useState(null),[previewMode,setPreviewMode]=useState('desktop')
 const [publicationOpen,setPublicationOpen]=useState(false)
 const [history,setHistory]=useState(false)
 const {user}=useAuth(),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [target,setTarget]=useState(null),[targetError,setTargetError]=useState('')
 const [destinationRevision,recheckDestination]=useState(0)
 useEffect(()=>{let active=true;setTarget(null);setTargetError('');supabase.rpc('website_figma_draft_target',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:row.id}).then(({data,error})=>{if(!active)return;if(error)setTargetError(error.message);else setTarget(data)});return()=>{active=false}},[project.organization_id,project.id,page.id,row.id,destinationRevision])
 const identity=['anka:figma-draft:v1',user?.id,project.id,page.id,row.id,approval?.id].join(':')
 const [state,setState]=useState(()=>{try{return JSON.parse(localStorage.getItem(identity)||'{}')}catch{return {}}})
 function persist(value){localStorage.setItem(identity,JSON.stringify(value));setState(value)}
 async function run(fn){if(busy)return;setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 async function call(action,extra={}){
  const {data,error}=await supabase.auth.getSession();if(error||!data?.session?.access_token)throw Error('Sign in to execute this saved draft.')
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN||(location.hostname==='anka-os.vercel.app'?'https://anka-chatgpt-broker-production-e042e349.up.railway.app':'')
  if(!origin)throw Error('Website draft execution is not configured.')
  const response=await fetch(new URL('/website-chat/figma-draft',origin),{method:'POST',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,scope:{organization_id:project.organization_id,project_id:project.id,card_kind:'engagement_work_item',card_id:row.evidence.work_item_id},page_id:page.id,version_id:row.id,approval_id:approval?.id,...extra})})
  const result=await response.json();if(!response.ok)throw Error(result.error||'Draft execution unavailable. Retain the original request for retry.');return result
 }
 async function approve(refresh=true){
  const request=state.approvalRequest||crypto.randomUUID();persist({...state,approvalRequest:request})
  const {data,error}=await supabase.rpc('approve_website_figma_build',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:row.id,p_request:request,p_checksum:row.evidence.checksum,p_target:target.target_id,p_destination_checksum:target.checksum})
  if(error)throw error;if(refresh)await onChanged();return data
 }
 async function save(){
  const prepared=state.prepared||await call('prepare'),command=state.command||{request_id:crypto.randomUUID(),expected_version:prepared.draft.version}
  persist({...state,prepared,command})
  const receipt=await call('save',command)
  if(receipt.published!==false||receipt.wordpress?.status!=='draft'||receipt.wordpress.post_id!==prepared.draft.post_id||receipt.render_contract?.version_id!==row.id||receipt.render_contract?.payload_checksum!==row.evidence.checksum)throw Error('Draft receipt mismatch. Keep the original request.')
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(receipt.wordpress.blocks))),b=>b.toString(16).padStart(2,'0')).join('')
  if(sha!==receipt.render_contract.blocks_sha256)throw Error('Saved blocks differ from the execution receipt.')
  persist({...state,prepared,command,receipt});setMessage('Exact Figma source saved as an editable WordPress draft.');await onChanged()
 }
 const ownApproval=approval?.author_id===user?.id&&Date.parse(approval.created_at)>Date.now()-86400000
 return <article aria-label={'Saved Figma build '+page.title}>
 <h4>{page.title||page.path} · Saved Figma build</h4><p>{row.created_at} · Version {row.id}</p>
 <FigmaOriginalFrames pageTitle={page.title||page.path} fileKey={row.evidence.build.source.file_key} version={row.evidence.build.source.file_version}
   desktop={row.evidence.build.source.desktop_id} mobile={row.evidence.build.source.mobile_id} workCardHref={pageWorkspacePath(project.id,page.id,'content')}/>
 <Preview project={project} build={row.evidence.build} onReady={setSourceReady}/>
 <FigmaPageCopyReview project={project} page={page} build={row.evidence.build}/>
 {approval&&<ExternalFigmaDesign key={row.id} project={project} page={page} row={row}/>}
 {row.evidence.build.assets.some(a=>a.workshop)&&<details><summary>Original media used on this page</summary><ul>{row.evidence.build.assets.filter(a=>a.workshop).map(a=><li key={a.id}>{a.breakpoint} · {a.workshop.name}{a.workshop.version_number?' · v'+a.workshop.version_number:''}{a.media_role?' · '+a.media_role:''}</li>)}</ul></details>}
 {target&&<p>Draft destination: {target.base_url} · {page.path} · Site {target.site_id}. This updates this page’s explicitly bound WordPress draft.</p>}
 {targetError&&(user?.id===project.owner_id?<WebsitePrivateDraftSetup project={project} page={page} version={row.id} onBound={destination=>{setMessage('Private WordPress draft #'+destination.post_id+' is ready.');recheckDestination(n=>n+1)}}/>:<p role="status">Ask the project owner to connect this page’s draft.</p>)}
 {user?.id===project.owner_id&&row.evidence.build.executable&&!ownApproval&&<><label><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I reviewed desktop, mobile, wording, destinations and conversion limitations for this saved version.</label><button disabled={!reviewed||!sourceReady||busy||!target} onClick={()=>run(approve)}>Approve this version for WordPress draft</button></>}
 {ownApproval&&<><p>Approved for draft only. The destination must have the Figma renderer and an explicit page draft grant.</p><button disabled={busy} onClick={()=>run(save)}>{state.command?'Retry identical draft save':'Save approved version as draft'}</button>
 <button disabled={busy} onClick={()=>run(async()=>{setWpPreview(null);const current=await call('preview');if(state.receipt&&current.version!==state.receipt.wordpress.version)throw Error('WordPress draft changed since the saved receipt.');setWpPreview(current);setMessage('Reopened the saved WordPress draft.');})}>Reopen WordPress draft</button></>}
 {project.id==='90d76f02-69a6-47e2-b77e-7bac5adf6f2c'&&user?.id===project.owner_id&&target&&row.evidence.build.executable&&
  <PrivateBuild project={project} page={page} row={row} approval={ownApproval?approval:null} canApprove={reviewed&&sourceReady}
   approve={approve} call={call} run={run} busy={busy} setPreview={setWpPreview} setMessage={setMessage} onChanged={onChanged}/>}
 {wpPreview&&<section aria-label="Saved WordPress preview"><h4>WordPress preview</h4><p>Draft {wpPreview.post_id} · {wpPreview.origin} · revision {wpPreview.version.slice(0,8)}</p>
 <div role="group" aria-label="WordPress preview size">{['desktop','mobile'].map(size=><button key={size} aria-pressed={previewMode===size} onClick={()=>setPreviewMode(size)}>{size==='desktop'?'Desktop':'Mobile'}</button>)}</div>
 <WordPressFrame html={wpPreview.html} width={previewMode==='desktop'?1200:390}/></section>}
 {ownApproval&&<details open={publicationOpen} onToggle={e=>setPublicationOpen(e.currentTarget.open)}><summary>Publish reviewed design</summary>
    <p>Open Website delivery to check all six widths on the saved draft. Confirm the installed theme in WordPress before release. Recheck after edits.</p>
 <a className="workspace-button" href={'/sphere/workspace/projects/'+project.id+'?tab=overview&settingsView=connectors#delivery-'+page.id}>Open draft checks</a>
 {publicationOpen&&<WebsiteDesignPublication project={project} page={page} row={row} approval={approval} actorId={user.id} figma/>}</details>}
 {state.receipt&&<p>Draft {state.receipt.wordpress.post_id} · Revision {state.receipt.wordpress.revision_id} · Work receipt {state.receipt.work.version_id}</p>}
 <button aria-expanded={history} onClick={()=>setHistory(value=>!value)}>Draft revision receipts on this page’s Work card</button>
 {history&&<WorkCardAssets project={project} cardKey={'engagement_work_item:'+row.evidence.work_item_id} initialOpen/>}
 {message&&<p role="status">{message}</p>}
 </article>
}



function OpenSavedBuild({project,page,summary,approval,onChanged}){
 const [row,setRow]=useState(null),[error,setError]=useState(''),[attempt,retry]=useState(0)
 useEffect(()=>{
  let active=true
  const args={p_org:project.organization_id,p_project:project.id,p_ids:[summary.id]}
  setError('')
  supabase.rpc('read_website_figma_build_request',args).then(({data,error})=>{
   if(!active)return
   if(error)throw error
   const record=data?.find(r=>r.id===summary.id&&r.evidence?.page_id===page.id&&
    r.evidence.action==='website_figma_build'&&r.evidence.checksum===summary.evidence.checksum)
   if(!record)throw Error('The selected Figma version could not be reopened.')
   setRow(record)
  }).catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[project.organization_id,project.id,page.id,summary.id,summary.evidence.checksum,attempt])
 if(error)return <p role="alert">{error} <button onClick={()=>retry(n=>n+1)}>Retry saved version</button></p>
 if(!row)return <p role="status">Opening saved Figma version…</p>
 return <SavedBuild project={project} page={page} row={row} approval={approval} onChanged={onChanged}/>
}

export default function WebsiteFigmaBuild({project,pages,requestedCopy}){
 const [media,setMedia]=useState(null),[ready,setReady]=useState({})
 const markReady=useCallback((id,value)=>setReady(old=>old[id]===value?old:{...old,[id]:value}),[])
 const [selectedPage,setSelectedPage]=useState(pages[0]?.id||'')
 const [settings,setSettings]=useState(null),[file,setFile]=useState(null),[rows,setRows]=useState([]),[mappings,setMappings]=useState([]),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[review,setReview]=useState(false)
 const indexed=useRef(false)
 const [index,setIndex]=useState(null)
 const singlePageId=pages.length===1?pages[0].id:null
 const readSaved=useCallback(async()=>{
  const scope={p_org:project.organization_id,p_project:project.id}
  const [connection,history,delivery]=await Promise.all([
   supabase.rpc('work_figma_settings',scope),
   supabase.rpc('website_figma_history',singlePageId?{...scope,p_page:singlePageId}:scope),
   supabase.rpc('sphere_delivery',{p_project:project.id}),
  ])
  if(connection.error||history.error)throw connection.error||history.error
  return {settings:connection.data,rows:history.data||[],index:delivery.data?.source}
 },[project.organization_id,project.id,singlePageId])
 const load=useCallback(async(isCurrent=()=>true)=>{
  const saved=await readSaved()
  if(isCurrent()){setSettings(saved.settings);setRows(saved.rows);setIndex(saved.index)}
 },[readSaved])
 useEffect(()=>{
  let active=true
  load(()=>active).catch(e=>{if(active)setMessage(e.message)})
  return ()=>{active=false}
 },[load])
 useEffect(()=>{
  if(indexed.current||file||!index||index.file_key!==settings?.file?.file_key||index.revision!==settings.revision)return
  indexed.current=true
  const frames=index.catalog.frames.filter(f=>f.kind==='website')
  const auto=matchPages(pages,frames,index.pins).filter(m=>!m.issues.length&&(!index.pins[m.id]||index.pins[m.id].version===index.file_version))
  setFile({fileKey:index.file_key,version:index.file_version,frames})
  setMappings(auto.map(m=>({id:crypto.randomUUID(),page_id:m.id,desktop:m.desktop,mobile:m.mobile,previous:rows.find(r=>r.evidence.action==='website_figma_build'&&r.evidence.page_id===m.id)?.id||null,workshop_media:{}})))
  setMessage(auto.length+' of '+pages.length+' pages matched. Confirm remaining variants and review approved copy before conversion.')
 },[pages,settings,index,rows,file])
 async function run(fn){if(busy)return;setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 async function invoke(action,extra={}){
  const {data,error}=await supabase.functions.invoke('project-figma',{body:{org:project.organization_id,project:project.id,revision:settings.revision,action,...extra}})
  if(error){
   const detail=await error.context?.clone?.().json().catch(()=>null)
   throw Error(detail?.error||'Figma action failed. Refresh frames if the source or connection changed.')
  }
  if(data?.error)throw Error(data.error)
  return data
 }
 function latest(page){return rows.find(r=>r.evidence.action==='website_figma_build'&&r.evidence.page_id===page.id)}
 function change(page,key,value){setPreview(null);setReview(false);if(key!=='content_version_id')setMedia(null);setMappings(old=>{const m=old.find(m=>m.page_id===page.id)||{id:crypto.randomUUID(),page_id:page.id,previous:latest(page)?.id||null,desktop:'',mobile:''};return [...old.filter(x=>x.page_id!==page.id),{...m,id:crypto.randomUUID(),...(m.design_version_id?{design_version_id:undefined,content_version_id:undefined}:{}),workshop_media:key==='content_version_id'?m.workshop_media||{}:{},content_checksum:null,[key]:value}]})}
 function applyApprovedDesign(page,design,copy){
  setPreview(null);setReview(false);setMedia(null)
  setMappings(old=>[...old.filter(m=>m.page_id!==page.id),{
   id:crypto.randomUUID(),page_id:page.id,previous:latest(page)?.id||null,desktop:design.desktop_id,mobile:design.mobile_id,
   design_version_id:design.version_id,content_version_id:copy,content_checksum:null,workshop_media:{}
  }])
 }
 async function chooseMedia(){
  const chosen=mappings.filter(m=>m.desktop||m.mobile)
  validateFrameMappings(chosen,pages,file.frames)
  const [layers,library]=await Promise.all([invoke('inspect-media',{version:file.version,mappings:chosen}),invoke('list-workshop-photos')])
  setMedia({slots:layers.pages,photos:library.photos,more:library.more,offset:50})
 }
 function changeMedia(pageId,slot,id){
  setMappings(old=>old.map(m=>{
   if(m.page_id!==pageId)return m
   const selected={...m.workshop_media}
   if(id)selected[slot]=id;else delete selected[slot]
   return {...m,id:crypto.randomUUID(),workshop_media:selected}
  }))
  setPreview(null);setReview(false)
 }
 function batches(selection){
  const ids=selection.flatMap(m=>[m.desktop,m.mobile]).filter(Boolean)
  if(new Set(ids).size!==ids.length)throw Error('Each frame must be used once. Check overlapping page assignments.')
  return Array.from({length:Math.ceil(selection.length/12)},(_,i)=>selection.slice(i*12,i*12+12))
 }
 const waitingForCopy=mappings.some(m=>(m.desktop||m.mobile)&&m.content_version_id===undefined)
 async function previewBatch(){if(waitingForCopy)throw Error('Wait for copy verification on each mapped page.');setPreview(null);setReview(false);const chosen=mappings.filter(m=>m.desktop||m.mobile);const result={version:file.version,sources:[]};for(const group of batches(chosen)){validateFrameMappings(group,pages,file.frames);const preview=await invoke('preview-build',{version:file.version,mappings:group});if(preview.version!==file.version)throw Error('Figma changed during preview.');result.sources.push(...preview.sources)}setMappings(old=>old.map(m=>{const s=result.sources.find(s=>s.id===m.id);return s?{...m,content_checksum:s.build.source.content?.checksum??null}:m}));setPreview(result)}
 async function saveBatch(){if(!review||!preview||!preview.sources.every(s=>ready[s.id]))throw Error('Review the mapping and converted previews first.');const result={saved:[]};for(const group of batches(mappings.filter(m=>m.desktop||m.mobile))){try{const receipt=await invoke('save-build',{version:preview.version,mappings:group});result.saved.push(...receipt.saved)}catch(e){await load();throw Error(result.saved.length+' versions confirmed. Retry the same reviewed batch to recover saved requests. '+e.message)}}await load();setPreview(null);setMappings([]);setMedia(null);setReview(false);setMessage(result.saved.length+' page source versions saved. Review each exact version for draft execution.')}
 return <section aria-label="Build from Figma" style={{minWidth:0,maxWidth:'100%'}}>
 <h3>Build from Figma</h3>
 {!settings&&!message&&<p>Loading project connection…</p>}
 {settings&&!settings.file&&<p>Choose the Figma file for this project to see its desktop and mobile designs. <a href={'/sphere/workspace/projects/'+project.id+'?tab=overview&settingsView=connectors&connector=figma'}>Open project connections</a></p>}
 {settings?.file&&<><p>Project file · {settings.file.name||settings.file.file_key}</p><button disabled={busy} onClick={()=>run(async()=>{
   const next=await invoke('frames')
   next.frames=next.frames.filter(f=>frameKind(f)==='website')
   if(!file){
    const auto=matchPages(pages,next.frames,index?.pins).filter(m=>!m.issues.length&&(!index?.pins?.[m.id]||index.pins[m.id].version===next.version))
    setMappings(auto.map(m=>({id:crypto.randomUUID(),page_id:m.id,desktop:m.desktop,mobile:m.mobile,previous:latest({id:m.id})?.id||null,workshop_media:{}})))
    setMessage(auto.length+' pages matched. Review remaining pages.')
   }
   if(file&&next.version!==file.version){
    setMappings([])
    setMessage('Figma changed. Refresh the index in Website delivery and review new sources before saving.')
   }
   setFile(next);setMedia(null);setPreview(null);setReview(false)
  })}>{file?'Refresh source frames':'Choose frames from bound file'}</button></>}
 {file&&<>
   {settings.file&&index&&<p>Indexed designs · Check the approved copy and SEO plan for each page.</p>}
   <p>Source version {file.version}. Leave both fields empty to skip a page in this batch.</p>
   <div style={{display:'grid',gap:12}}>{pages.map(page=>{
     const mapping=mappings.find(item=>item.page_id===page.id)||{}
     const title=page.title||page.path
     return <fieldset key={page.id} disabled={busy}>
       <legend>{title} · {page.path}</legend>
       {['desktop','mobile'].map(mode=><label key={mode} style={{display:'block'}}>{mode==='desktop'?'Desktop':'Mobile'} frame
         <select aria-label={title+' '+mode+' frame'} style={{display:'block',width:'100%',maxWidth:600}}
           value={mapping[mode]||''} onChange={e=>change(page,mode,e.target.value)}>
           <option value="">Choose frame</option>
           {file.frames.map(f=><option key={f.id} value={f.id}>{f.page} / {f.name} ({f.id})</option>)}
         </select>
       </label>)}
       <FigmaOriginalFrames pageTitle={title} fileKey={settings.file?.file_key} version={file.version} desktop={mapping.desktop} mobile={mapping.mobile}
         workCardHref={pageWorkspacePath(project.id,page.id,'content')}/>
       {(pages.length===1||mapping.desktop||mapping.mobile)&&<CopySelection key={project.organization_id+':'+project.id+':'+page.id}
         fileKey={settings.file.file_key} file={file} mapping={mapping} onUseDesign={(design,copy)=>applyApprovedDesign(page,design,copy)}
         project={project} page={page} requestedCopy={pages.length===1?requestedCopy:null} value={mapping.content_version_id} onChange={value=>change(page,'content_version_id',value)}/>}
     </fieldset>
   })}</div>
   <button disabled={busy||waitingForCopy||!mappings.some(m=>m.desktop||m.mobile)} onClick={()=>run(previewBatch)}>Preview mapped pages</button>
 </>}
 {file&&mappings.length>0&&<button disabled={busy} onClick={()=>run(chooseMedia)}>Choose Workshop media</button>}
 {media&&<FigmaWorkshopMedia {...media} project={project} pages={pages} busy={busy} mappings={mappings} onChange={changeMedia} onMore={()=>run(async()=>{
   const next=await invoke('list-workshop-photos',{offset:media.offset})
   setMedia(old=>({...old,more:next.more,offset:old.offset+50,photos:[...new Map([...old.photos,...next.photos].map(p=>[p.version_id,p])).values()]}))
 })}/>}
 {preview&&<div>{preview.sources.map(s=><BatchPreview key={s.id} project={project} page={pages.find(p=>p.id===s.page_id)} source={s} onReady={markReady}/>)}<label><input type="checkbox" disabled={busy} checked={review} onChange={e=>setReview(e.target.checked)}/> I reviewed these page mappings and source previews.</label><button disabled={busy||!review||!preview.sources.every(s=>ready[s.id])} onClick={()=>run(saveBatch)}>Save reviewed source versions</button></div>}
 {pages.some(p=>latest(p))&&<label>Saved page build<select aria-label="Saved page build" value={selectedPage} onChange={e=>setSelectedPage(e.target.value)}>{pages.map(p=><option key={p.id} value={p.id}>{p.title||p.path}{latest(p)?'':' · No Figma build'}</option>)}</select></label>}
 {pages.filter(p=>p.id===selectedPage).map(page=>{const row=latest(page);return row?<OpenSavedBuild key={row.id+':'+rows.find(a=>a.evidence.action==='website_figma_build_approval'&&a.evidence.version_id===row.id)?.id} project={project} page={page} summary={row} approval={rows.find(a=>a.evidence.action==='website_figma_build_approval'&&a.evidence.version_id===row.id)} onChanged={load}/>:null})}
 {rows.filter(r=>r.evidence.action==='website_figma_build').length>pages.filter(p=>latest(p)).length&&<details><summary>Earlier Figma source versions</summary>{rows.filter(r=>r.evidence.action==='website_figma_build'&&pages.some(p=>p.id===r.evidence.page_id)&&latest(pages.find(p=>p.id===r.evidence.page_id))?.id!==r.id).map(r=><p key={r.id}>{r.created_at} · {r.id} · Figma {r.evidence.file_version}</p>)}</details>}
 {message&&<p role="status">{message}</p>}
 </section>
}

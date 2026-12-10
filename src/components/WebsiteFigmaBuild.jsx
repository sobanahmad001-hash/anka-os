import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import {figmaPreviewDocument,validateFrameMappings} from '../data/figmaWebsiteBuild.js'
import WorkCardAssets from './WorkCardAssets.jsx'

function Preview({build}){
 const [mode,setMode]=useState('desktop')
 const host=useRef(null),[available,setAvailable]=useState(1200)
 useEffect(()=>{const observer=new ResizeObserver(entries=>setAvailable(entries[0].contentRect.width));if(host.current)observer.observe(host.current);return()=>observer.disconnect()},[])
 const width=build.source[mode+'_width']||(mode==='mobile'?390:1200),scale=Math.min(1,available/width)
 return <div><div role="group" aria-label="Figma responsive preview">{['desktop','mobile'].map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m==='desktop'?'Desktop':'Mobile'}</button>)}</div>
 <div ref={host} style={{maxWidth:'100%',height:624*scale,overflow:'hidden',position:'relative'}}><iframe loading="lazy" title={'Figma '+mode+' converted preview'} sandbox="" srcDoc={figmaPreviewDocument(build,mode)} style={{position:'absolute',transform:'scale('+scale+')',transformOrigin:'top left',width,height:620,border:'1px solid #ccc',background:'white'}}/></div>
 <p>Converted editable layout · {build.executable?'Ready for review':'Execution blocked by unsupported layers'}</p>
 <details open={!build.executable}><summary>Conversion limitations ({build.issues.length})</summary><ul>{build.issues.map((i,k)=><li key={k}><strong>{i.severity==='blocked'?'Blocked':'Review'}</strong> · {i.breakpoint} · {i.node_name} ({i.node_id}): {i.message}</li>)}</ul></details></div>
}

function SavedBuild({project,page,row,approval,onChanged}){
 const [history,setHistory]=useState(false)
 const {user}=useAuth(),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [target,setTarget]=useState(null),[targetError,setTargetError]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('website_figma_draft_target',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:row.id}).then(({data,error})=>{if(!active)return;if(error)setTargetError(error.message);else setTarget(data)});return()=>{active=false}},[project.organization_id,project.id,page.id,row.id])
 const identity=['anka:figma-draft:v1',user?.id,project.id,page.id,row.id,approval?.id].join(':')
 const [state,setState]=useState(()=>{try{return JSON.parse(localStorage.getItem(identity)||'{}')}catch{return {}}})
 function persist(value){localStorage.setItem(identity,JSON.stringify(value));setState(value)}
 async function run(fn){if(busy)return;setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 async function call(action,extra={}){
  const {data,error}=await supabase.auth.getSession();if(error||!data?.session?.access_token)throw Error('Sign in to execute this saved draft.')
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN||(location.hostname==='anka-os.vercel.app'?'https://anka-chatgpt-broker-production-e042e349.up.railway.app':'')
  if(!origin)throw Error('Website draft execution is not configured.')
  const response=await fetch(new URL('/website-chat/figma-draft',origin),{method:'POST',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,scope:{organization_id:project.organization_id,project_id:project.id,card_kind:'engagement_work_item',card_id:row.evidence.work_item_id},page_id:page.id,version_id:row.id,approval_id:approval.id,...extra})})
  const result=await response.json();if(!response.ok)throw Error(result.error||'Draft execution unavailable. Retain the original request for retry.');return result
 }
 async function approve(){
  const request=state.approvalRequest||crypto.randomUUID();persist({...state,approvalRequest:request})
  const {error}=await supabase.rpc('approve_website_figma_build',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:row.id,p_request:request,p_checksum:row.evidence.checksum,p_target:target.target_id,p_destination_checksum:target.checksum})
  if(error)throw error;await onChanged()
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
 <p>Figma file version {row.evidence.build.source.file_version} · <a target="_blank" rel="noreferrer" href={'https://www.figma.com/design/'+row.evidence.build.source.file_key+'?node-id='+row.evidence.build.source.desktop_id.replace(':','-')+'&version-id='+encodeURIComponent(row.evidence.build.source.file_version)}>Source desktop frame</a></p>
 <Preview build={row.evidence.build}/>
 {target&&<p>Draft destination: {target.base_url} · {page.path} · Site {target.site_id}. This updates this page’s explicitly bound WordPress draft.</p>}
 {targetError&&<p role="status">Draft destination unavailable: {targetError}</p>}
 {user?.id===project.owner_id&&row.evidence.build.executable&&!ownApproval&&<><label><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I reviewed desktop, mobile, wording, destinations and conversion limitations for this saved version.</label><button disabled={!reviewed||busy||!target} onClick={()=>run(approve)}>Approve this version for WordPress draft</button></>}
 {ownApproval&&<><p>Approved for draft only. The destination must have the Figma renderer and an explicit page draft grant.</p><button disabled={busy} onClick={()=>run(save)}>{state.command?'Retry identical draft save':'Save approved version as draft'}</button>
 <button disabled={busy} onClick={()=>run(async()=>{const current=await call('read');if(state.receipt&&current.version!==state.receipt.wordpress.version)throw Error('WordPress draft has changed since this receipt.');setMessage('Reopened draft '+current.post_id+' · current version '+current.version);})}>Reopen WordPress draft</button></>}
 {state.receipt&&<p>Draft {state.receipt.wordpress.post_id} · Revision {state.receipt.wordpress.revision_id} · Work receipt {state.receipt.work.version_id}</p>}
 <button aria-expanded={history} onClick={()=>setHistory(value=>!value)}>Draft revision receipts on this page’s Work card</button>
 {history&&<WorkCardAssets project={project} cardKey={'engagement_work_item:'+row.evidence.work_item_id} initialOpen/>}
 {message&&<p role="status">{message}</p>}
 </article>
}

export default function WebsiteFigmaBuild({project,pages}){
 const [selectedPage,setSelectedPage]=useState(pages[0]?.id||'')
 const [settings,setSettings]=useState(null),[file,setFile]=useState(null),[rows,setRows]=useState([]),[mappings,setMappings]=useState([]),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[review,setReview]=useState(false)
 const scope={p_org:project.organization_id,p_project:project.id}
 async function load(){const [a,b]=await Promise.all([supabase.rpc('work_figma_settings',scope),supabase.rpc('read_website_figma_builds',scope)]);if(a.error||b.error)throw a.error||b.error;setSettings(a.data);setRows(b.data||[])}
 useEffect(()=>{let active=true;Promise.all([supabase.rpc('work_figma_settings',scope),supabase.rpc('read_website_figma_builds',scope)]).then(([a,b])=>{if(!active)return;if(a.error||b.error)throw a.error||b.error;setSettings(a.data);setRows(b.data||[])}).catch(e=>{if(active)setMessage(e.message)});return()=>{active=false}},[project.id,project.organization_id])
 async function run(fn){if(busy)return;setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 async function invoke(action,extra={}){const {data,error}=await supabase.functions.invoke('project-figma',{body:{org:project.organization_id,project:project.id,revision:settings.revision,action,...extra}});if(error)throw Error('Figma action failed. Refresh frames if the source or connection changed.');if(data?.error)throw Error(data.error);return data}
 function latest(page){return rows.find(r=>r.evidence.action==='website_figma_build'&&r.evidence.page_id===page.id)}
 function change(page,key,value){setPreview(null);setReview(false);setMappings(old=>{const m=old.find(m=>m.page_id===page.id)||{id:crypto.randomUUID(),page_id:page.id,previous:latest(page)?.id||null,desktop:'',mobile:''};return [...old.filter(x=>x.page_id!==page.id),{...m,id:crypto.randomUUID(),[key]:value}]})}
 async function previewBatch(){setPreview(null);setReview(false);const chosen=mappings.filter(m=>m.desktop||m.mobile);validateFrameMappings(chosen,pages,file.frames);setPreview(await invoke('preview-build',{version:file.version,mappings:chosen}))}
 async function saveBatch(){if(!review||!preview)throw Error('Review the mapping and converted previews first.');const result=await invoke('save-build',{version:preview.version,mappings:mappings.filter(m=>m.desktop||m.mobile)});await load();setPreview(null);setMappings([]);setReview(false);setMessage(result.saved.length+' page source versions saved. Review each exact version for draft execution.')}
 return <section aria-label="Build from Figma" style={{minWidth:0,maxWidth:'100%'}}>
 <h3>Build from Figma</h3><p>Map desktop and mobile frames from this project’s connected Figma file to existing pages. Saved imports preserve the source version; native Anka designs remain available.</p>
 {!settings&&!message&&<p>Loading project connection…</p>}
 {settings&&!settings.file&&<p>Choose a verified Figma file in this project’s Figma connection settings first.</p>}
 {settings?.file&&<><p>Bound file: {settings.file.name||settings.file.file_key}</p><button disabled={busy} onClick={()=>run(async()=>{setFile(await invoke('frames'));setPreview(null);setReview(false)})}>{file?'Refresh source frames':'Choose frames from bound file'}</button></>}
 {file&&<><p>Source version {file.version}. Leave both fields empty to skip a page in this batch.</p><div style={{display:'grid',gap:12}}>{pages.map(page=>{const m=mappings.find(m=>m.page_id===page.id)||{};return <fieldset key={page.id} disabled={busy}><legend>{page.title||page.path} · {page.path}</legend>{['desktop','mobile'].map(mode=><label key={mode} style={{display:'block'}}>{mode==='desktop'?'Desktop':'Mobile'} frame<select aria-label={(page.title||page.path)+' '+mode+' frame'} style={{display:'block',width:'100%',maxWidth:600}} value={m[mode]||''} onChange={e=>change(page,mode,e.target.value)}><option value="">Choose frame</option>{file.frames.map(f=><option key={f.id} value={f.id}>{f.page} / {f.name} ({f.id})</option>)}</select></label>)}</fieldset>})}</div><button disabled={busy||!mappings.length} onClick={()=>run(previewBatch)}>Preview mapped pages</button></>}
 {preview&&<div>{preview.sources.map(s=><article key={s.id}><h4>{pages.find(p=>p.id===s.page_id)?.title}</h4><Preview build={s.build}/></article>)}<label><input type="checkbox" disabled={busy} checked={review} onChange={e=>setReview(e.target.checked)}/> I reviewed these page mappings and source previews.</label><button disabled={busy||!review} onClick={()=>run(saveBatch)}>Save reviewed source versions</button></div>}
 {pages.some(p=>latest(p))&&<label>Saved page build<select aria-label="Saved page build" value={selectedPage} onChange={e=>setSelectedPage(e.target.value)}>{pages.map(p=><option key={p.id} value={p.id}>{p.title||p.path}{latest(p)?'':' · No Figma build'}</option>)}</select></label>}
 {pages.filter(p=>p.id===selectedPage).map(page=>{const row=latest(page);return row?<SavedBuild key={row.id+':'+rows.find(a=>a.evidence.action==='website_figma_build_approval'&&a.evidence.version_id===row.id)?.id} project={project} page={page} row={row} approval={rows.find(a=>a.evidence.action==='website_figma_build_approval'&&a.evidence.version_id===row.id)} onChanged={load}/>:null})}
 {rows.filter(r=>r.evidence.action==='website_figma_build').length>pages.filter(p=>latest(p)).length&&<details><summary>Earlier Figma source versions</summary>{rows.filter(r=>r.evidence.action==='website_figma_build'&&pages.some(p=>p.id===r.evidence.page_id)&&latest(pages.find(p=>p.id===r.evidence.page_id))?.id!==r.id).map(r=><p key={r.id}>{r.created_at} · {r.id} · Figma {r.evidence.build.source.file_version}</p>)}</details>}
 {message&&<p role="status">{message}</p>}
 </section>
}

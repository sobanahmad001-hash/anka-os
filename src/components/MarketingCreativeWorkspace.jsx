import DesignAssetUpload from './DesignAssetUpload.jsx'
import {officialDesignImageSources} from '../data/designAttachmentSources.js'
import {useOrganization} from '../context/OrganizationContext.jsx'
import {designCapabilities} from '../data/designWorkshopContext.js'
import {useEffect,useMemo,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {createCreativeConversationRepository,creativePromptContent,creativeScopeKey} from '../data/marketingCreativeWorkspace.js'
import DesignUnifiedMediaComposer from './DesignUnifiedMediaComposer.jsx'
import DesignGeneratedMediaResult from './DesignGeneratedMediaResult.jsx'
import CreativeConversationAssets from './CreativeConversationAssets.jsx'
import './marketingCreativeWorkspace.css'

const repository=createCreativeConversationRepository(supabase)
export default function MarketingCreativeWorkspace(props){
 const {organizationId,projectId,engagementId,serviceId,actorId}=props
 if(!serviceId)return <p>Select a Design service to open creative conversations.</p>
 return <CreativeSession key={creativeScopeKey({organizationId,projectId,engagementId,serviceId,actorId})} {...props}/>
}
function CreativeSession({studio,access,organizationId,projectId,engagementId,serviceId,actorId,signal,requestedSource=null,requestedTarget=''}){
 const {activeMembership}=useOrganization();const canEdit=designCapabilities(activeMembership).createDraft
 const tabDrafts=useRef({})
 const scope=useMemo(()=>({organizationId,projectId,engagementId,serviceId,actorId}),[organizationId,projectId,engagementId,serviceId,actorId])
 const context=useMemo(()=>({kind:'engagement',id:engagementId,service_id:serviceId}),[engagementId,serviceId])
 const [mode,setMode]=useState('image'),[conversations,setConversations]=useState([]),[conversation,setConversation]=useState(null)
 const [prompt,setPrompt]=useState(''),[data,setData]=useState(null),[jobs,setJobs]=useState([]),[focused,setFocused]=useState(null),[compare,setCompare]=useState(null)
 const [busy,setBusy]=useState(false),[generationBusy,setGenerationBusy]=useState(false),[error,setError]=useState(''),[prepared,setPrepared]=useState(false),[reference,setReference]=useState(null),[uploadOpen,setUploadOpen]=useState(false),[jobCursor,setJobCursor]=useState(null)
 const alive=useRef(true),lock=useRef(false),epoch=useRef(0),pending=useRef(null)
 const storageKey='anka:creative-workspace:'+creativeScopeKey(scope)
 useEffect(()=>{alive.current=true;try{pending.current=JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{setError('Recovery storage is unavailable. Saving is blocked until restored.')};return()=>{alive.current=false;epoch.current++}},[storageKey])
 const current=token=>alive.current&&!signal?.aborted&&token===epoch.current
 useEffect(()=>{let active=true;repository.list(scope,mode,signal).then(rows=>{if(active)setConversations(rows)}).catch(reason=>{if(active&&!signal?.aborted)setError(reason.message)});return()=>{active=false}},[scope,mode,signal,conversation?.id])
 async function run(action){if(lock.current||generationBusy||signal?.aborted)return;lock.current=true;setBusy(true);setError('');const token=epoch.current;try{await action(token)}catch(reason){if(current(token))setError(reason.message)}finally{lock.current=false;if(current(token))setBusy(false)}}
 async function refresh(token,target=conversation){
  const loaded=await studio.load(engagementId)
  if(!current(token))return
  if(loaded.engagement?.id!==engagementId||loaded.engagement?.project_id!==projectId||loaded.engagement?.organization_id!==organizationId)throw Error('Project scope changed')
  setData(loaded)
  const versions=(loaded.creativeBriefVersions||[]).filter(v=>v.creative_brief_id===target?.brief_id)
  const result=await studio.listMediaGenerations({context})
  if(current(token)){setJobs(result.items.filter(job=>job.request?.organization_id===organizationId&&versions.some(v=>v.id===job.request.creative_brief_version_id)));setJobCursor(result.next||null)}
  return loaded
 }
 async function olderJobs(token){
  if(!jobCursor||!conversation)return
  const result=await studio.listMediaGenerations({context,before_created_at:jobCursor.created_at,before_id:jobCursor.id})
  if(!current(token))return
  const allowed=new Set((data?.creativeBriefVersions||[]).filter(v=>v.creative_brief_id===conversation.brief_id).map(v=>v.id))
  setJobs(old=>[...old,...result.items.filter(job=>job.request?.organization_id===organizationId&&allowed.has(job.request.creative_brief_version_id)&&!old.some(item=>item.id===job.id))]);setJobCursor(result.next||null)
 }
 async function open(row){await run(async token=>{
  const loaded=await refresh(token,row);if(!current(token))return
  const versions=(loaded.creativeBriefVersions||[]).filter(v=>v.creative_brief_id===row.brief_id).sort((a,b)=>b.version_number-a.version_number)
  setConversation(row);setPrompt(versions[0]?.content?.instructions||'');setFocused(null);setCompare(null);setPrepared(false)
  setReference(row.source?{source:{kind:'media_output',id:row.source.output_id,checksum:row.source.checksum,operation_key:row.source.operation_key},purpose:'motion'}:null)
 })}
 function persist(value){sessionStorage.setItem(storageKey,JSON.stringify(value));if(sessionStorage.getItem(storageKey)!==JSON.stringify(value))throw Error('Cannot retain the retry identity');pending.current=value}
 async function create(token,source=null){
  if(!canEdit)throw Error('Design editing access is required')
  const input=pending.current?.kind==='create'?pending.current.input:{id:crypto.randomUUID(),mode:source?'video':mode,title:prompt.trim().slice(0,80)||`New ${source?'video':mode} conversation`,source}
  persist({kind:'create',input});const row=await repository.create(scope,input,signal)
  if(!current(token))return
  pending.current=null;sessionStorage.removeItem(storageKey);setConversation(row);setMode(row.mode);setPrepared(false);setJobs([]);setFocused(null);setCompare(null)
  const retainedSource=row.source||input.source
  setReference(retainedSource?{source:{kind:'media_output',id:retainedSource.output_id,checksum:retainedSource.checksum,operation_key:retainedSource.operation_key},purpose:'motion'}:null)
  await refresh(token,row);return row
 }
 const brief=data?.creativeBriefs?.find(b=>b.id===conversation?.brief_id&&b.marketing_conversation_id===conversation?.id)
 const confirmedForSettings=data?.creativeBriefVersions?.find(v=>v.id===brief?.frozen_version_id&&v.creative_brief_id===brief.id)
 const settingsReady=Boolean(confirmedForSettings?.content?.instructions===prompt.trim())
 const versions=(data?.creativeBriefVersions||[]).filter(v=>v.creative_brief_id===brief?.id).sort((a,b)=>b.version_number-a.version_number)
 async function prepare(token){
  if(!canEdit)throw Error('Design editing access is required')
  let row=conversation;if(!row)row=await create(token)
  if(!current(token)||!row)return
  const loaded=await studio.load(engagementId);if(!current(token))return
  const root=loaded.creativeBriefs.find(b=>b.id===row.brief_id&&b.marketing_conversation_id===row.id)
  if(!root)throw Error('Conversation brief is unavailable')
  const confirmed=loaded.creativeBriefVersions.find(v=>v.id===root.frozen_version_id&&v.creative_brief_id===root.id)
  if(!pending.current&&confirmed?.content?.instructions===prompt.trim()){
   await refresh(token,row);if(current(token))setPrepared(true);return
  }
  const request=pending.current?.kind==='brief'?pending.current:{kind:'brief',conversationId:row.id,row,save:{creative_brief_id:root.id,visibility:'official',engagement_id:engagementId,brand_id:loaded.engagement.brand_id,engagement_service_id:serviceId,expected_revision:root.revision,operation_key:crypto.randomUUID(),content:creativePromptContent(prompt,row.mode,row.title),source_version_ids:[]},freezeKey:crypto.randomUUID()}
  if(request.conversationId!==row.id)throw Error('Recover the pending conversation before preparing a different one')
  persist(request);const saved=await studio.saveCreativeBrief(request.save);if(!current(token))return
  await studio.freezeCreativeBrief({creative_brief_id:saved.brief.id,creative_brief_version_id:saved.version.id,expected_revision:saved.brief.revision,operation_key:request.freezeKey})
  if(!current(token))return
  sessionStorage.removeItem(storageKey);pending.current=null;await refresh(token,row);if(current(token))setPrepared(true)
 }
 async function recoverSaved(token){
  if(!canEdit)throw Error('Design editing access is required')
  const request=pending.current
  if(!request)return
  if(request.kind==='create'){await create(token);return}
  if(request.kind!=='brief'||!request.row||request.row.project_id!==projectId||request.row.organization_id!==organizationId||request.row.engagement_id!==engagementId||request.row.service_id!==serviceId||request.row.id!==request.conversationId||request.save?.creative_brief_id!==request.row.brief_id)throw Error('Saved recovery scope is invalid')
  const saved=await studio.saveCreativeBrief(request.save)
  if(!current(token))return
  await studio.freezeCreativeBrief({creative_brief_id:saved.brief.id,creative_brief_version_id:saved.version.id,expected_revision:saved.brief.revision,operation_key:request.freezeKey})
  if(!current(token))return
  setConversation(request.row);setMode(request.row.mode);setPrompt(request.save.content.instructions)
  sessionStorage.removeItem(storageKey);pending.current=null;await refresh(token,request.row);if(current(token))setPrepared(true)
 }
 function switchTab(next){
  if(busy||generationBusy||pending.current||mode===next)return
  tabDrafts.current[mode]={conversation,prompt,data,jobs,focused,compare,prepared,reference,jobCursor}
  epoch.current++;const saved=tabDrafts.current[next]||{}
  setMode(next);setConversation(saved.conversation||null);setPrompt(saved.prompt||'');setData(saved.data||null);setJobs(saved.jobs||[]);setFocused(saved.focused||null);setCompare(saved.compare||null);setPrepared(Boolean(saved.prepared));setReference(saved.reference||null);setJobCursor(saved.jobCursor||null);setError('')
 }
 const locked=busy||generationBusy
 function newConversation(nextMode=mode){if(locked||pending.current)return;epoch.current++;setMode(nextMode);setConversation(null);setPrompt('');setData(null);setJobs([]);setFocused(null);setCompare(null);setReference(null);setJobCursor(null);setPrepared(false);setError('')}
 async function uploadReference(input){
  await run(async token=>{
   if(!canEdit||input.engagement_id!==engagementId||input.brand_id!==data?.engagement?.brand_id)throw Error('Upload context changed')
   const result=await studio.uploadAssetVersion(input)
   if(!current(token))return
   if(result?.asset?.engagement_id!==engagementId||result.version?.organization_id!==organizationId||!result.version?.id)throw Error('Upload receipt could not be verified; retry the original upload')
   await refresh(token);if(current(token)){setUploadOpen(false);setReference({source:{kind:'design_asset_version',id:result.version.id,checksum:result.version.content_checksum},purpose:mode==='video'?'motion':'image'});setPrepared(false)}
  })
 }
 function sendToVideo(job,output){run(token=>create(token,{job_id:job.id,operation_key:job.operation_key,output_id:output.id,checksum:output.checksum}))}
 if(signal?.aborted)return <p>Project access changed. Reopen this workspace.</p>
 return <section className="creative-workspace" aria-label="Marketing creative workspace">
  <header className="creative-topbar"><div><span className="creative-eyebrow">BRANDING & DESIGN</span><h2>Make something worth seeing.</h2></div><div role="tablist" aria-label="Creative type">{['image','video'].map(tab=><button type="button" role="tab" aria-selected={mode===tab} disabled={locked||Boolean(pending.current)} key={tab} onClick={()=>switchTab(tab)}>{tab==='image'?'Image':'Video'}</button>)}</div></header>
  <div className="creative-layout"><aside className="creative-history"><button type="button" disabled={locked||Boolean(pending.current)} onClick={()=>newConversation()}>＋ New conversation</button><h3>{mode==='image'?'Image':'Video'} conversations</h3>{conversations.map(row=><button type="button" key={row.id} aria-current={conversation?.id===row.id?'true':undefined} disabled={locked||Boolean(pending.current)} onClick={()=>open(row)}>{row.title}<small>{new Date(row.created_at).toLocaleDateString()}</small></button>)}{!conversations.length&&<p>Your saved conversations will appear here.</p>}</aside>
  <div className="creative-main"><div className="creative-stage" hidden={jobs.length>0&&(!focused||jobs.some(j=>j.id===focused.id))} aria-label="Creative preview">{focused?<div className={compare?'creative-comparison':''}><DesignGeneratedMediaResult job={focused} access={access} organizationId={organizationId} signal={signal} large/>{compare&&<DesignGeneratedMediaResult job={compare} access={access} organizationId={organizationId} signal={signal} large/>}</div>:<div className="creative-empty"><span aria-hidden="true">{mode==='image'?'✧':'▷'}</span><h3>{mode==='image'?'Your next visual starts here.':'Give your idea a little motion.'}</h3><p>{mode==='image'?'Describe a still or build a carousel from saved images.':'Describe a clip, animate an exact image, or assemble a reel.'}</p></div>}</div>
  <div className="creative-versions" aria-label="Saved creative versions">{jobs.map((job,index)=><article key={job.id} className={focused?.id===job.id?'selected':''}><DesignGeneratedMediaResult job={job} access={access} organizationId={organizationId} signal={signal}/><button type="button" onClick={()=>setFocused(job)}>Take {index+1} · {job.status.replaceAll('_',' ')}</button><button type="button" disabled={!focused||focused.id===job.id} onClick={()=>setCompare(job)}>Compare</button>{job.outputs?.filter(o=>['image/png','image/jpeg'].includes(o.mime_type)).map(output=><span key={output.id}><button type="button" disabled={locked||!canEdit} onClick={()=>sendToVideo(job,output)}>Use in video</button><button type="button" disabled={locked||!canEdit} onClick={()=>{setReference({source:{kind:'media_output',id:output.id,checksum:output.checksum,operation_key:job.operation_key},purpose:'image'});setPrepared(false)}}>AI edit image</button></span>)}</article>)}</div>
  {jobCursor&&<button type="button" disabled={locked} onClick={()=>run(olderJobs)}>Load older takes</button>}
  <CreativeConversationAssets key={storageKey+mode+(requestedSource||'')+requestedTarget} requestedSource={requestedSource} requestedTarget={requestedTarget} studio={studio} access={access} organizationId={organizationId} projectId={projectId} engagementId={engagementId} serviceId={serviceId} actorId={actorId} signal={signal} canEdit={canEdit} mode={mode} selectedJob={focused} onSelect={setFocused}/>
  <div className="creative-composer"><label htmlFor="creative-prompt">{mode==='image'?'Describe your image':'Describe your video'}</label><textarea id="creative-prompt" rows="3" maxLength={8000} value={prompt} disabled={locked||Boolean(pending.current)} placeholder={mode==='image'?'A visual direction, a scene, a new perspective…':'What happens, how it moves, and how it should feel…'} onChange={event=>{setPrompt(event.target.value);setPrepared(false)}}/>
  <div className="creative-reference-controls"><button type="button" disabled={locked||!canEdit} onClick={()=>run(async token=>{await refresh(token);if(current(token))setUploadOpen(true)})}>Upload reference</button><button type="button" disabled={locked} onClick={()=>run(token=>refresh(token))}>Project references</button>{data&&<label>Starting image <select value={reference?.source?.kind==='design_asset_version'?reference.source.id:''} disabled={locked} onChange={e=>{const source=officialDesignImageSources(data,organizationId,engagementId).find(item=>item.id===e.target.value);setReference(source?{source,purpose:mode==='video'?'motion':'image'}:null);setPrepared(false)}}><option value="">None / selected generated original</option>{officialDesignImageSources(data,organizationId,engagementId).map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}{reference&&<button type="button" disabled={locked} onClick={()=>{setReference(null);setPrepared(false)}}>Remove reference</button>}</div>
  {uploadOpen&&data&&<DesignAssetUpload workspace={data} contextKey={storageKey} canUpload={canEdit&&!locked} busy={busy} onUpload={uploadReference} onClose={()=>setUploadOpen(false)}/>}
  <div className="creative-composer-actions"><span>{reference?'Exact saved image selected':'No reference selected'}</span><button type="button" disabled={locked||!canEdit||!prompt.trim()} onClick={()=>run(pending.current?recoverSaved:prepare)}>{pending.current?'Recover saved request':'Save and confirm creative brief'}</button></div>
  {canEdit&&(prepared||settingsReady)&&brief?.frozen_version_id&&<DesignUnifiedMediaComposer key={brief.frozen_version_id+mode} studio={studio} mode={mode} outputKind={mode==='video'&&reference?'motion':mode} organizationId={organizationId} userId={actorId} context={context} brief={brief} signal={signal} preferredInput={reference} historyVersionIds={versions.map(v=>v.id)} officialImages={officialDesignImageSources(data,organizationId,engagementId)} onBusyChange={setGenerationBusy} onEditBrief={()=>setPrepared(false)} onRequestChange={job=>setJobs(old=>[job,...old.filter(j=>j.id!==job.id)])} onOutput={job=>{setFocused(job);setJobs(old=>[job,...old.filter(j=>j.id!==job.id)])}}/>}
  {pending.current&&<button type="button" disabled={locked} onClick={()=>run(recoverSaved)}>Recover exact saved request</button>}{error&&<p role="alert">{error}</p>}{busy&&<p role="status">Saving the exact creative context…</p>}</div>
  {versions.length>0&&<details><summary>Saved prompt versions · {versions.length}</summary>{versions.map(v=><button type="button" disabled={locked} key={v.id} onClick={()=>{setPrompt(v.content.instructions);setPrepared(false)}}>Version {v.version_number} · {v.content.title}</button>)}</details>}
  {mode==='video'&&<p className="creative-capability-note">Audio and reference inputs depend on the selected model. Footage-to-footage AI editing is not connected; use the reel editor to trim, frame, reorder and caption retained clips.</p>}
  </div></div>
 </section>
}

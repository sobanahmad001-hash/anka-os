import {useEffect,useMemo,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {scopedCreativeRows} from '../data/marketingCreativeLibrary.js'
import {createCreativeWorkRepository,creativeSourceKey} from '../data/creativeWorkLinks.js'
import CreativeAssembly from './CreativeAssembly.jsx'
import ReelAssembly from './ReelAssembly.jsx'
import CreativeCalendarEntry from './CreativeCalendarEntry.jsx'
import {projectCalendarHref} from '../data/marketingDestinationDelivery.js'
import DesignGeneratedMediaResult from './DesignGeneratedMediaResult.jsx'
const repository=createCreativeWorkRepository(supabase)
const originalSource=(job,output)=>({kind:'original',job_id:job.id,output_id:output.id,checksum:output.checksum})
export default function CreativeConversationAssets({studio,access,organizationId,projectId,engagementId,serviceId,actorId,signal,canEdit,mode,selectedJob,onSelect,requestedSource=null,requestedTarget=''}){
 const scope=useMemo(()=>({organizationId,projectId,engagementId,serviceId}),[organizationId,projectId,engagementId,serviceId])
 const key=JSON.stringify([organizationId,projectId,engagementId,serviceId,actorId,mode])
 const [open,setOpen]=useState(false),[rows,setRows]=useState([]),[saved,setSaved]=useState([]),[campaigns,setCampaigns]=useState([]),[campaign,setCampaign]=useState(''),[cursor,setCursor]=useState(null)
 const [editor,setEditor]=useState(null),[targets,setTargets]=useState([]),[links,setLinks]=useState([]),[target,setTarget]=useState(requestedTarget),[source,setSource]=useState(null),[linkOpen,setLinkOpen]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[mutationPending,setMutationPending]=useState(false)
 const alive=useRef(true),flight=useRef(false),pending=useRef(null)
 const recoveryKey='anka:creative-work-link:'+key
 const editorKey='anka:creative-inline-editor:'+key
 useEffect(()=>{if(requestedSource)return;try{const stored=JSON.parse(sessionStorage.getItem(editorKey)||'null');if(stored){setEditor(stored.editor);setCampaign(stored.campaign||'');run(()=>reopen({...stored.editor,campaign_id:stored.campaign}))}}catch{setNotice('Editor recovery unavailable')}},[editorKey,requestedSource])
 useEffect(()=>{if(editor)sessionStorage.setItem(editorKey,JSON.stringify({editor,campaign}))},[editor, campaign,editorKey])
 useEffect(()=>{alive.current=true;try{pending.current=JSON.parse(sessionStorage.getItem(recoveryKey)||'null');if(pending.current){setSource(pending.current.source);setTarget(pending.current.targetKind+':'+pending.current.targetId);setLinkOpen(true);setNotice('A link request needs recovery. Retry it unchanged.')}}catch{setNotice('Link recovery storage unavailable')};return()=>{alive.current=false}},[recoveryKey])
 const valid=()=>alive.current&&!signal?.aborted
 async function run(action){if(flight.current||!valid())return;flight.current=true;setBusy(true);setNotice('');try{await action()}catch(e){if(valid())setNotice(e.message)}finally{flight.current=false;if(valid())setBusy(false)}}
 async function load(more=false){
  const media=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId},...(more&&cursor?{before_created_at:cursor.created_at,before_id:cursor.id}:{})})
  if(!valid())return
  const checked=scopedCreativeRows(media.items,{organizationId,engagementId,serviceId})
  setRows(old=>more?[...old,...checked.filter(row=>!old.some(item=>item.id===row.id))]:checked);setCursor(media.next)
  if(!more){
   const [compositions,campaignResult,posts,bindings]=await Promise.all([supabase.rpc('list_marketing_creative_compositions',{p_org:organizationId,p_project:projectId}),supabase.from('marketing_campaigns').select('id,name,organization_id,engagement_id').eq('organization_id',organizationId).eq('engagement_id',engagementId),repository.targets(scope,signal),repository.links(scope,signal)])
   if(!valid())return
   if(compositions.error||campaignResult.error)throw Error('Creative asset access unavailable')
   if(compositions.data.some(r=>r.organization_id!==organizationId||r.project_id!==projectId)||campaignResult.data.some(r=>r.organization_id!==organizationId||r.engagement_id!==engagementId))throw Error('Asset scope changed')
   setSaved(compositions.data.filter(r=>r.engagement_id===engagementId&&r.service_id===serviceId));setCampaigns(campaignResult.data);setTargets(posts);setLinks(bindings)
  }
 }
 useEffect(()=>{const requested=requestedSource;if(!requested)return;run(async()=>{
  if(requested.startsWith('composition:')){const {data,error}=await supabase.rpc('list_marketing_creative_compositions',{p_org:organizationId,p_project:projectId});if(!valid())return;if(error)throw error;const item=data.find(r=>r.organization_id===organizationId&&r.project_id===projectId&&r.engagement_id===engagementId&&r.service_id===serviceId&&'composition:'+r.id===requested);if(!item)throw Error('This exact saved creative is unavailable in this project service');await reopen(item);return}
  let page=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId}});while(valid()){const checked=scopedCreativeRows(page.items,{organizationId,engagementId,serviceId});for(const job of checked){const output=job.outputs?.find(o=>creativeSourceKey(originalSource(job,o))===requested);if(output){await load();if(valid()){onSelect(job);setSource(originalSource(job,output));setLinkOpen(true)}return}}if(!page.next)break;page=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId},before_created_at:page.next.created_at,before_id:page.next.id})}throw Error('This exact retained original is unavailable')
 })},[key,requestedSource])
 const jobs=[...rows,...(selectedJob&&!rows.some(r=>r.id===selectedJob.id)?[selectedJob]:[])]
 async function editOriginal(format){await load();if(!valid())return;const outputs=selectedJob?.outputs?.filter(o=>format==='reel'?['image/png','image/jpeg','video/mp4','video/quicktime'].includes(o.mime_type):o.mime_type.startsWith('image/'))||[];const frames=outputs.slice(0,1).map(o=>({job_id:selectedJob.id,output_id:o.id,checksum:o.checksum,...(format==='reel'?{aspect:'9:16',audio:'preserve',fit:'cover',duration_ms:3000,start_ms:0,caption:''}:{})}));setEditor({key:crypto.randomUUID(),title:'',format,frames,delay_ms:1000});setOpen(false);setLinkOpen(false)}
 async function reopen(item){
  await load();if(!valid())return
  const restored=[]
  for(const frame of item.frames){let job=jobs.find(j=>j.id===frame.job_id);if(!job){let page=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId}});while(valid()){job=scopedCreativeRows(page.items,{organizationId,engagementId,serviceId}).find(j=>j.id===frame.job_id);if(job||!page.next)break;page=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId},before_created_at:page.next.created_at,before_id:page.next.id})}}if(!job||!job.outputs?.some(o=>o.id===frame.output_id&&o.checksum===frame.checksum))throw Error('Exact composition original is unavailable');restored.push(job)}
  if(!valid())return;setRows(old=>[...old,...restored.filter(j=>!old.some(r=>r.id===j.id))]);setCampaign(item.campaign_id);setEditor({...item,key:item.key||item.id||crypto.randomUUID()});if(item.id&&!pending.current)setSource({kind:'composition',id:item.id});onSelect(restored[0]);setOpen(false);setLinkOpen(Boolean(pending.current))
 }
 async function save(value){
  if(!canEdit)throw Error('Design editing access is required')
  const {data,error}=await supabase.rpc('save_marketing_creative_composition',{p_org:organizationId,p_project:projectId,p_engagement:engagementId,p_service:serviceId,p_campaign:campaign,p_request:value.requestId,p_title:value.title,p_format:value.format,p_frames:value.frames,p_delay:value.delay})
  if(!valid())throw Error('Project changed')
  if(error)throw error
  if(data.id!==value.requestId||data.project_id!==projectId||data.campaign_id!==campaign||data.service_id!==serviceId)throw Error('Composition receipt changed')
  setSaved(old=>[data,...old.filter(r=>r.id!==data.id)]);setSource({kind:'composition',id:data.id});setNotice('Exact version saved in Assets. Choose a post when ready.')
 }
 async function prepareLink(next){await load();if(valid()){if(pending.current&&creativeSourceKey(next)!==creativeSourceKey(pending.current.source))throw Error('Recover the pending link first');setSource(next);setLinkOpen(true)}}
 async function link(){
  if(!canEdit||!source||!target)throw Error('Choose a creative and a post')
  const [targetKind,targetId]=target.split(':');const request=pending.current||{requestId:crypto.randomUUID(),targetKind,targetId,source}
  if(request.targetKind!==targetKind||request.targetId!==targetId||creativeSourceKey(request.source)!==creativeSourceKey(source))throw Error('Recover the original link before changing its target')
  sessionStorage.setItem(recoveryKey,JSON.stringify(request));if(sessionStorage.getItem(recoveryKey)!==JSON.stringify(request))throw Error('Could not retain retry identity');pending.current=request
  const receipt=await repository.link(scope,request,signal);if(!valid())return
  setLinks(old=>[receipt,...old.filter(r=>r.id!==receipt.id)]);pending.current=null;sessionStorage.removeItem(recoveryKey);setNotice('Exact creative linked once. The post schedule is unchanged.')
 }
 if(signal?.aborted)return null
 const blocked=busy||mutationPending||Boolean(pending.current)
 const currentLinks=source?links.filter(l=>l.source_key===creativeSourceKey(source)):[]
 return <section className="creative-context-tools" aria-label="Creative assets and editing">
  <div className="creative-context-toolbar"><button type="button" disabled={blocked} aria-expanded={open} onClick={()=>run(async()=>{await load();if(valid())setOpen(!open)})}>Assets{saved.length?` · ${saved.length}`:''}</button>
   {mode==='video'&&selectedJob?.status!=='ready'&&<button type="button" disabled={blocked} onClick={()=>run(()=>editOriginal('reel'))}>Create reel</button>}
   {selectedJob?.status==='ready'&&<><button type="button" disabled={blocked} onClick={()=>run(()=>editOriginal(mode==='video'?'reel':'still'))}>{mode==='video'?'Edit reel':'Edit image'}</button>{mode==='image'&&<button type="button" disabled={busy} onClick={()=>run(()=>editOriginal('carousel'))}>Make carousel</button>}{selectedJob.outputs?.map(o=><button key={o.id} type="button" disabled={blocked||!canEdit} onClick={()=>run(()=>prepareLink(originalSource(selectedJob,o)))}>Add {selectedJob.outputs.length>1?o.id:'original'} to calendar</button>)}</>}
   {source?.kind==='composition'&&<button type="button" disabled={busy||!canEdit} onClick={()=>run(()=>prepareLink(source))}>Add saved version to calendar</button>}
  </div>
  {open&&<aside className="creative-assets-browser" aria-label="Project creative assets"><header><h3>Assets</h3><button type="button" onClick={()=>setOpen(false)}>Close Assets</button></header><p>Retained originals and saved versions in this project.</p>
   <div className="creative-assets-grid">{saved.filter(item=>mode==='video'?['video','reel'].includes(item.format):!['video','reel'].includes(item.format)).map(item=><button type="button" key={item.id} disabled={busy} onClick={()=>run(()=>reopen(item))}><strong>{item.title}</strong><span>{item.format} · {item.frames.length} source{item.frames.length===1?'':'s'}</span><small>Saved {new Date(item.created_at).toLocaleString()}</small></button>)}</div>
   <div className="creative-assets-grid">{rows.filter(j=>j.status==='ready'&&j.outputs?.some(o=>mode==='video'?['video/mp4','video/quicktime','image/png','image/jpeg'].includes(o.mime_type):o.mime_type.startsWith('image/'))).map(job=><div key={job.id}><DesignGeneratedMediaResult job={job} access={access} organizationId={organizationId} signal={signal}/><button type="button" onClick={()=>{onSelect(job);setOpen(false);setEditor(null);setSource(null)}}>Open in conversation</button></div>)}</div>
   {cursor&&<button type="button" disabled={busy} onClick={()=>run(()=>load(true))}>Older assets</button>}{!saved.length&&!rows.length&&<p>No retained creatives yet.</p>}
  </aside>}
  {editor&&<div className="creative-inline-editor" aria-label="Edit selected creative"><header><h3>{editor.format==='reel'?'Reel editor':editor.format==='carousel'?'Carousel editor':'Image editor'}</h3><button type="button" disabled={blocked} onClick={()=>{setEditor(null);sessionStorage.removeItem(editorKey)}}>Close editor</button></header><label>Campaign for saved version <select value={campaign} disabled={blocked} onChange={e=>{setCampaign(e.target.value);setEditor(old=>({...old,id:null,key:crypto.randomUUID()}))}}><option value="">Choose an existing campaign to save</option>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
   {editor.format==='reel'?<ReelAssembly compact onPendingChange={setMutationPending} key={editor.key+campaign} initial={editor} jobs={jobs} access={access} signal={signal} recoveryKey={key+campaign+editor.key} onSave={canEdit&&campaign?save:null}/>:<CreativeAssembly compact onPendingChange={setMutationPending} key={editor.key+campaign} initial={editor} jobs={jobs} access={access} signal={signal} recoveryKey={key+campaign+editor.key} onSave={canEdit&&campaign?save:null}/>}
  </div>}
  {linkOpen&&<div className="creative-post-link" aria-label="Link exact creative to post"><label>Post / calendar item <select value={target} disabled={busy||Boolean(pending.current)} onChange={e=>setTarget(e.target.value)}><option value="">Keep in Assets — not linked to a post</option>{targets.map(t=><option key={t.recordKind+':'+t.id} value={t.recordKind+':'+t.id}>{t.title} · {t.due_date||'Unscheduled'}</option>)}</select></label><p>{target?(targets.find(t=>t.recordKind+':'+t.id===target)?.due_date?'Links to the existing scheduled post.':'This post is unscheduled. Linking will not set a date.'):'The creative remains in Assets until you choose a post.'}</p><button type="button" disabled={busy||!canEdit||!target} onClick={()=>run(link)}>{pending.current?'Recover exact link':'Link exact version'}</button>{currentLinks.map(l=><a key={l.id} href={projectCalendarHref(projectId,l.target_kind,l.target_id)}>Open calendar delivery</a>)}</div>}
  {linkOpen&&canEdit&&source&&<CreativeCalendarEntry key={creativeSourceKey(source)} scope={scope} actorId={actorId} source={source}
   title={source.kind==='composition'?saved.find(item=>item.id===source.id)?.title:''} campaignId={source.kind==='composition'?saved.find(item=>item.id===source.id)?.campaign_id:null} disabled={blocked}
   onLinked={row=>{setLinks(old=>[row,...old.filter(link=>link.id!==row.id)]);setNotice('Calendar entry saved with the exact creative version.')}}/>}
  {busy&&<p role="status">Checking exact project assets…</p>}{notice&&<p role="status">{notice}</p>}
 </section>
}

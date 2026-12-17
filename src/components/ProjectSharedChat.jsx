import GuidedWorkspace from './GuidedWorkspace.jsx'
import {saveWorkshopReply} from '../data/workshopCardDraft.js'; import {supabase} from '../lib/supabase.js'; import {workshopConversation} from '../data/workshopConversation.js'
import {suggestedWorkshopAction} from '../data/workshopAction.js'
import WorkshopContentTools from './WorkshopContentTools.jsx'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import BrandingGuidelineReview from './BrandingGuidelineReview.jsx'
import {guidelineProposal} from '../data/brandingGuidelineProposal.js'
import ProjectCreativeLibrary from './ProjectCreativeLibrary.jsx'
import BrandingChatImage from './BrandingChatImage.jsx'
import BrandWorksheetPreview,{replyIconPath} from './BrandWorksheetPreview.jsx'
import {LogoChoices} from './LogoSuite.jsx'
import {assetGroups,parseAssetDraft} from '../data/brandAssetGroups.js'
import {logoOptions} from '../data/logoSuite.js'
import BrandDirections from './BrandDirections.jsx'
import {readDirections} from '../data/brandDirections.js'
import AssistantReplyMarkdown from './AssistantReplyMarkdown.jsx'
import {brandingQuestion} from '../data/brandWorkspace.js'
import './sharedConversation.css'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {PROJECT_CHAT_CHANNELS} from '../data/projectChatChannels.js'
import {projectSharedChat} from '../data/projectSharedChatRepository.js'
import {projectDeliveryContext} from '../data/projectDeliveryContext.js'
import {projectChatRecovery} from '../data/projectChatRecovery.js'
import WorkChatCardAction from './WorkChatCardAction.jsx'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'

export default function ProjectSharedChat(props){
 if(props.creativeMode)return <ProjectCreativeLibrary key={props.workspace.project.id} workspace={props.workspace} actorId={props.actorId} signal={props.signal}/>
 if(props.unified&&props.guided)return <GuidedWorkspace key={props.workspace.project.id} id={props.workspace.project.id} owner refresh={props.onRefresh}>
  {guide=><SharedProjectConversation {...props} guide={guide}/>}
 </GuidedWorkspace>
 return <SharedProjectConversation {...props}/>
}
function SharedProjectConversation({guide,unified=false,workspace,actorId,channel='project',creativeMode=false,signal,onRefresh,onChannel,onBusy,onDirty,selection,repository:channelRepository=projectSharedChat}) {
 const repository=useMemo(()=>unified?workshopConversation(channelRepository):channelRepository,[unified,channelRepository])
 const scope=useMemo(()=>({organizationId:workspace.project.organization_id,projectId:workspace.project.id,channel}),[workspace.project.organization_id,workspace.project.id,channel])
 const recovery=useMemo(()=>projectChatRecovery(globalThis.sessionStorage,actorId,scope),[actorId,scope])
 const [imageReply,setImageReply]=useState(null)
 const initial=useRef(recovery.read()).current
 const [workTarget,setWorkTarget]=useState(null),[draftNotice,setDraftNotice]=useState(''); const [toolRequest,setToolRequest]=useState(null)
 const [connectorBusy,setConnectorBusy]=useState(false)
 const [page,setPage]=useState(null),[text,setText]=useState(initial.text),[error,setError]=useState(''),[busy,setBusy]=useState(false),[aiBusy,setAiBusy]=useState(false),[aiDirty,setAiDirty]=useState(false)
 const followLatest=useRef(true)
 const request=useRef(initial.request),lock=useRef(false),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{onBusy?.(busy||aiBusy||connectorBusy);return()=>onBusy?.(false)},[busy,aiBusy,connectorBusy,onBusy])
 useEffect(()=>{onDirty?.(Boolean(text.trim()||request.current||aiDirty));return()=>onDirty?.(false)},[text,busy,aiDirty,onDirty])
 const context=projectDeliveryContext(workspace)
 const selected=selection?.cardId?context.records.find(row=>row.id===selection.cardId&&row.kind===selection.cardKind):null
 const selectedRow=selected?(selected.kind==='project_task'?workspace.projectTasks:workspace.engagementWorkItems)?.find(row=>row.id===selected.id&&row.organization_id===scope.organizationId&&row.project_id===scope.projectId):null
 useEffect(()=>{
  let active=true
  setPage(null);setError('')
  repository.read(scope,{signal}).then(value=>{if(active)setPage(value)}).catch(reason=>{if(active&&reason.name!=='AbortError')setError(reason.message)})
  return()=>{active=false}
 },[scope,signal,repository])
 async function send(event,type='message'){
  event?.preventDefault();if(lock.current||(type==='message'&&!text.trim()&&!request.current))return
  lock.current=true;setBusy(true);setError('')
  const pending=request.current||Object.freeze({id:crypto.randomUUID(),body:text.trim(),type})
  request.current=pending
  try{
   recovery.write({text,request:pending})
   if(pending.type==='status')await repository.status(scope,pending,{signal})
   else await repository.send(scope,pending,{signal})
   const latest=await repository.read(scope,{signal})
   recovery.clear()
   if(alive.current&&!signal?.aborted){setPage(latest);request.current=null;setText('')}
  }catch(reason){if(alive.current&&reason.name!=='AbortError')setError(reason.message)}finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 async function recoverReply(original){
  if(lock.current||original.author_id!==actorId)return
  lock.current=true;setBusy(true);setError('')
  try{
   const reply=await repository.recoverReply(scope,original,{signal})
   if(alive.current&&!signal?.aborted)setPage(current=>current&&current.messages.some(m=>m.id===reply.id)?current:current&&{...current,messages:[...current.messages,reply]})
  }catch(reason){if(alive.current&&reason.name!=='AbortError')setError('Could not reopen a saved AI reply for this message. No new AI request was sent.')}
  finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 async function reload(older=false){
  if(lock.current)return
  lock.current=true;setBusy(true);setError('')
  try{
   const next=await repository.read(scope,{signal,...(older?{cursor:page.cursor}:{})})
   if(alive.current&&!signal?.aborted)setPage(current=>older?{...next,messages:[...next.messages,...current.messages]}:next)
  }catch(reason){if(alive.current&&reason.name!=='AbortError')setError(reason.message)}finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 const thread=useRef(null)
 async function openCommand(request,panel){
  await repository.send(scope,request,{signal})
  const updated=await repository.read(scope,{signal})
  if(alive.current&&!signal?.aborted){setPage(updated);setToolRequest({panel})}
 }
 const lastMessage=page?.messages.at(-1)?.id
 useEffect(()=>{if(thread.current&&followLatest.current)thread.current.scrollTop=thread.current.scrollHeight},[lastMessage])
 const branding=channel==='branding'
 const brandContext=(branding||unified)?{
  project:workspace.project.name,
  ...(creativeMode?{task:'Develop campaign creative only. Marketing owns strategy, goals and dates. Distinguish proposals from produced files. Do not claim generation, export or launch without a receipt.'}:{}),
  cardIds:[(workspace.engagementWorkItems||[]).find(item=>item.pipeline_evidence_phase_key==='branding.positioning')?.id,selected?.kind==='engagement_work_item'?selected.id:null],
  foundation:(workspace.engagementWorkItems||[]).filter(item=>item.pipeline_evidence_phase_key==='branding.positioning').map(item=>({title:item.title,wording:item.description?.slice(0,400)})).slice(0,1),
  discussion:(page?.messages||[]).filter(row=>!row.body.startsWith('Raahbaan mood board proposal')&&!row.body.startsWith('Propose a distinct visual revision')).slice(-3).map(row=>({role:row.role,text:brandingQuestion(row.body).slice(0,240)})),
 }:null
 return <section className="shared-conversation" aria-label="Shared project chats">
  {channel==='project'&&<WorkshopContentTools selection={selection} onTarget={setWorkTarget} disabled={aiBusy||busy} draftNotice={draftNotice} key={scope.organizationId+scope.projectId} workspace={workspace} actorId={actorId} signal={signal} onLockChange={setConnectorBusy} toolRequest={toolRequest}/>}
  {!unified&&!branding&&<nav className="flex flex-wrap gap-2" aria-label="Project chat channels">{PROJECT_CHAT_CHANNELS.map(item=><button key={item.id} className="workspace-button" aria-pressed={channel===item.id} disabled={busy||aiBusy||connectorBusy} onClick={()=>onChannel(item.id)}>{item.label}</button>)}</nav>}
  <div ref={thread} className="shared-thread" onScroll={event=>{const el=event.currentTarget;followLatest.current=el.scrollHeight-el.scrollTop-el.clientHeight<80}} role="log" aria-live="polite" aria-relevant="additions" tabIndex={0} aria-label="Conversation">
  {error&&<p role="alert">{error}</p>}
  {!page&&!error&&<p>Loading messages…</p>}
  {page?.has_older&&<button disabled={busy} onClick={()=>reload(true)}>Earlier messages</button>}
  {page&&!page.messages.length&&<h3>{branding?'What should this brand stand for?':'What would you like to work on?'}</h3>}
  {page?.messages.map(row=>{
   const branding=row.channel==='branding'||channel==='branding'
   const body=brandingQuestion(row.body)
   const action=unified&&row.role==='user'&&suggestedWorkshopAction(body)
   const directions=branding&&row.role==='assistant'&&row.evidence?.action==='ai_reply'&&readDirections(body)
   const ownerRequest=branding&&row.role==='assistant'&&page.messages.find(m=>m.id===row.evidence?.request_id&&m.role==='user')?.body
   const guideline=ownerRequest&&guidelineProposal(ownerRequest,body)
   const logoName=typeof ownerRequest==='string'&&ownerRequest.match(/^Logo options for ([^\r\n]{1,80})\n/)?.[1]
   const assetGroup=typeof ownerRequest==='string'&&assetGroups.find(g=>ownerRequest.startsWith('Draft '+g.label+' for '+workspace.project.name+'. Use sources as evidence.'))
   let assetDraft=null
   if(assetGroup){try{assetDraft=parseAssetDraft(assetGroup,body)}catch{/* Show the original reply if it needs review. */}}
   const logos=logoName&&row.evidence.action==='ai_reply'&&logoOptions(body)
   const structured=branding&&(/^(Raahbaan mood board proposal|Propose a distinct visual revision)/.test(body)||(body.trim().startsWith('{')||body.trim().startsWith('```json')))
   return <article key={row.id} className={row.role==='assistant'?'shared-answer':'shared-question'}><small>{row.role==='assistant'?'Anka':'Project member'}</small>
    {guideline?<BrandingGuidelineReview workspace={workspace} actorId={actorId} replyId={row.id} proposal={guideline}/>:assetDraft?<section><h3>{assetGroup.label}</h3><BrandWorksheetPreview kind={assetGroup.key} fields={assetDraft} name={workspace.project.name}/><dl>{assetGroup.fields.map(([key])=><div key={key}><dt>{key}</dt><dd>{assetDraft[key]||'Undecided'}</dd></div>)}</dl><Link to={'?tab=branding-work&workView=pipeline&pipelineService=branding&brandView='+assetGroup.key}>Open {assetGroup.label}</Link></section>:logos?<LogoChoices project={workspace.project} concepts={logos} name={logoName} replyId={row.id}/>:logoName?<p>The reply did not contain three usable vector concepts. Request new logo options in Branding chat.</p>:directions?<BrandDirections scope={{...scope,channel:'branding'}} selectedId={selection?.cardId} directions={directions} replyId={row.id}/>:structured?<details><summary>Saved mood board record</summary><pre>{body}</pre></details>:row.role==='assistant'?<><AssistantReplyMarkdown text={body}/>{branding&&<BrandWorksheetPreview kind="brand_graphics" fields={{'Example icon path':replyIconPath(body)}}/>}</>:<p>{body.startsWith('Logo options for ')?body.split('\n')[0]:body}</p>}
    {branding&&actorId===workspace.project.owner_id&&row.role==='assistant'&&row.evidence?.action==='ai_reply'&&(logos||/\b(create|generate|design|explore|make)\b[\s\S]{0,100}\b(image|imagery|photograph|logo)\b/i.test(ownerRequest||''))&&<button type="button" className="workspace-button" disabled={Boolean(imageReply)} onClick={()=>setImageReply({id:row.id,body:logos?logos.map(c=>logoName+' logo: '+c.title+'. '+c.reason).join('\n'):body,kind:logos||/\blogo\b/i.test(body)?'logo_suite':'mood_board'})}>{logos?'Explore logos with Higgsfield':'Create image from this reply'}</button>}
    {branding&&row.evidence?.research&&<details><summary>Website sources · {row.evidence.research.status==='incomplete'?'Incomplete':'Ready for review'}</summary>{row.evidence.research.sources?.filter(s=>s.url?.startsWith('https://')).map(s=><p key={s.url}><a href={s.url} rel="noreferrer" target="_blank">{s.title||s.url}</a></p>)}</details>}
    {(row.channel==='website'||channel==='website'||branding)&&row.role==='user'&&row.author_id===actorId&&row.reply_recovery_available===true&&!page.messages.some(m=>m.evidence?.request_id===row.id)&&<button type="button" className="workspace-button" disabled={busy} onClick={()=>recoverReply(row)}>Recover saved AI reply</button>}
    {(row.channel==='website'||channel==='website')&&/^[a-f0-9-]{36}$/i.test(row.evidence?.input?.page_id||row.evidence?.page_id||'')&&<a href={pageWorkspacePath(workspace.project.id,row.evidence?.input?.page_id||row.evidence.page_id,'content')}>Open this page’s Content</a>}
    {action&&<button type="button" className="workspace-button" onClick={()=>setToolRequest({panel:action.panel})}>{action.label}</button>}
    {row.evidence?.records&&<details><summary>Source records</summary>{row.evidence.records.map(record=><p key={record.kind+record.id}>{record.title} · {record.status} · {record.updated_at}{record.content_versions?.map(v=><span key={v.id}> · {v.title} v{v.version}</span>)}</p>)}</details>}</article>
  })}
  </div>
  {(branding||unified)&&imageReply&&<section aria-label="Create a Branding image"><BrandingChatImage key={scope.projectId+imageReply.id} workspace={workspace} actorId={actorId} reply={imageReply}/><button type="button" className="workspace-button" onClick={()=>setImageReply(null)}>Close image workspace</button></section>}
  <ProjectSharedAiAction guide={guide} workTarget={workTarget} onWorkshopCommand={unified?openCommand:undefined} unified={unified} onWorkshopAction={channel==='project'?panel=>setToolRequest({panel}):undefined} onBusyChange={setAiBusy} onDirtyChange={setAiDirty} requestKey={creativeMode?'marketing-creative':''} composer brandContext={brandContext} key={scope.organizationId+scope.projectId+channel+(creativeMode?':creative':'')} scope={scope} actorId={actorId} signal={signal} onAnswer={async(answer,input,target)=>{await reload();if(!target||!unified||signal?.aborted)return;try{await saveWorkshopReply(supabase,scope,target,answer);setDraftNotice("Draft saved and verified on "+target.title)}catch(e){setDraftNotice("Reply kept in Workshop. Could not confirm the draft on "+target.title+". "+e.message)}}}/>
  {branding&&creativeMode&&<ProjectCreativeLibrary key={scope.projectId} workspace={workspace} actorId={actorId} signal={signal}/>}
  <details className="shared-chat-options"><summary>{branding?'Conversation options':'Conversation tools'}</summary>
  {selection?.cardId&&!selected&&<p role="alert">The selected card is unavailable in this project. No card conversation was created.</p>}
  {!branding&&selected&&<div className="workspace-card p-4"><strong>Selected Work: {selected.title}</strong><p>{selected.status} · {selected.linkedVersionId||'No linked approved version recorded'}</p><Link to={selected.recordPath}>Open original Work card</Link></div>}
  {channel==='website'&&selectedRow&&<WorkChatCardAction key={scope.organizationId+scope.projectId+selected.kind+selected.id} detail={{kind:selected.kind,record:selectedRow,outputs:selected.artifact?[selected.artifact]:[]}} organizationId={scope.organizationId} actorId={actorId} signal={signal}/>}
  {!branding&&<details className="workspace-card p-4"><summary>Shared project work · {context.counts.complete}/{context.counts.total} complete</summary><button className="workspace-button" disabled={busy} onClick={onRefresh}>Refresh project records</button>{context.records.map(row=><p key={row.kind+row.id}><Link to={row.recordPath}>{row.title}</Link> · {row.status} · {row.department||'Project'} · {row.linkedVersionId||'No linked version'}</p>)}</details>
  }
  {page&&!branding&&<><button disabled={busy} onClick={()=>reload()}>Refresh shared chat</button>{!branding&&<button disabled={busy||Boolean(text.trim())||Boolean(request.current)} onClick={()=>send(null,'status')}>Ask for project status</button>}
  <form onSubmit={send}><label className="block">Message this project channel<textarea className="block w-full min-h-28" maxLength={8000} value={text} disabled={busy||Boolean(request.current)} onChange={event=>{try{recovery.write({text:event.target.value,request:null});setText(event.target.value)}catch{setError('Browser recovery storage is unavailable. No message was sent.')}}}/></label><button className="workspace-button" disabled={busy||(!text.trim()&&!request.current)}>{busy?'Saving…':request.current?'Retry same request':'Post to project · no AI'}</button></form></>}
  </details>
 </section>
}

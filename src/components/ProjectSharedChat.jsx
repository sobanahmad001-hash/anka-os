import BrandingMoodStudy from './BrandingMoodStudy.jsx'
import {pilotProject,moodCard} from '../data/brandingMoodStudy.js'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {PROJECT_CHAT_CHANNELS} from '../data/projectChatChannels.js'
import {projectSharedChat} from '../data/projectSharedChatRepository.js'
import {projectDeliveryContext} from '../data/projectDeliveryContext.js'
import {projectChatRecovery} from '../data/projectChatRecovery.js'
import WorkChatCardAction from './WorkChatCardAction.jsx'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'

export default function ProjectSharedChat({workspace,actorId,channel='project',signal,onRefresh,onChannel,onBusy,onDirty,selection,repository=projectSharedChat}) {
 const scope=useMemo(()=>({organizationId:workspace.project.organization_id,projectId:workspace.project.id,channel}),[workspace.project.organization_id,workspace.project.id,channel])
 const recovery=useMemo(()=>projectChatRecovery(globalThis.sessionStorage,actorId,scope),[actorId,scope])
 const initial=useRef(recovery.read()).current
 const [page,setPage]=useState(null),[text,setText]=useState(initial.text),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const request=useRef(initial.request),lock=useRef(false),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{onBusy?.(busy);return()=>onBusy?.(false)},[busy,onBusy])
 useEffect(()=>{onDirty?.(Boolean(text.trim()||request.current));return()=>onDirty?.(false)},[text,busy,onDirty])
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
 async function reload(older=false){
  if(lock.current)return
  lock.current=true;setBusy(true);setError('')
  try{
   const next=await repository.read(scope,{signal,...(older?{cursor:page.cursor}:{})})
   if(alive.current&&!signal?.aborted)setPage(current=>older?{...next,messages:[...next.messages,...current.messages]}:next)
  }catch(reason){if(alive.current&&reason.name!=='AbortError')setError(reason.message)}finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 return <section className="space-y-4" aria-label="Shared project chats">
  <nav className="flex flex-wrap gap-2" aria-label="Project chat channels">{PROJECT_CHAT_CHANNELS.map(item=><button key={item.id} className="workspace-button" aria-pressed={channel===item.id} disabled={busy} onClick={()=>onChannel(item.id)}>{item.label}</button>)}</nav>
  <p>Shared with authorized project members. Existing private conversations remain private.</p>
  {selection?.cardId&&!selected&&<p role="alert">The selected card is unavailable in this project. No card conversation was created.</p>}
  {selected&&<div className="workspace-card p-4"><strong>Selected Work: {selected.title}</strong><p>{selected.status} · {selected.linkedVersionId||'No linked approved version recorded'}</p><Link to={selected.recordPath}>Open original Work card</Link></div>}
  {channel==='website'&&selectedRow&&<WorkChatCardAction key={scope.organizationId+scope.projectId+selected.kind+selected.id} detail={{kind:selected.kind,record:selectedRow,outputs:selected.artifact?[selected.artifact]:[]}} organizationId={scope.organizationId} actorId={actorId} signal={signal}/>}
  {channel==='branding'&&workspace.project.id===pilotProject&&selected?.id===moodCard&&<BrandingMoodStudy key={scope.projectId} project={workspace.project} actorId={actorId} records={workspace.engagementWorkItems} signal={signal} editor/>}
  <ProjectSharedAiAction key={scope.organizationId+scope.projectId+channel} scope={scope} actorId={actorId} signal={signal} onAnswer={()=>reload()}/>
  <details className="workspace-card p-4"><summary>Shared project work · {context.counts.complete}/{context.counts.total} complete</summary><button className="workspace-button" disabled={busy} onClick={onRefresh}>Refresh project records</button>{context.records.map(row=><p key={row.kind+row.id}><Link to={row.recordPath}>{row.title}</Link> · {row.status} · {row.department||'Project'} · {row.linkedVersionId||'No linked version'}</p>)}</details>
  {error&&<p role="alert">{error}</p>}
  {!page&&!error&&<p>Loading shared chat…</p>}
  {page&&<><button className="workspace-button" disabled={busy} onClick={()=>reload()}>Refresh shared chat</button><button className="workspace-button" disabled={busy||Boolean(text.trim())||Boolean(request.current)} onClick={()=>send(null,'status')}>Ask for project status</button><div className="space-y-3">{page.messages.map(row=><article className="workspace-card p-4" key={row.id}><strong>{row.role==='assistant'?(row.evidence?.action==='ai_reply'?'Project assistant · AI response':'Project assistant · recorded status'):'Project member'}</strong><p className="whitespace-pre-wrap break-words">{row.body}</p>{row.evidence?.records&&<details><summary>Source records · {row.evidence.observed_at}</summary>{row.evidence.records.map(record=><p key={record.kind+record.id}>{record.title} · {record.status} · {record.linked_version_id||'No linked version'} · {record.updated_at}{record.content_versions?.map(version=><span className="block" key={version.id}>{version.title} · draft v{version.version} · {version.id}</span>)}</p>)}</details>}<small>{row.author_id} · {row.created_at}</small></article>)}{!page.messages.length&&<p>No shared messages yet.</p>}{page.has_older&&<button className="workspace-button" disabled={busy} onClick={()=>reload(true)}>Load earlier messages</button>}</div>
  <form onSubmit={send}><label className="block">Message this project channel<textarea className="block w-full min-h-28" maxLength={8000} value={text} disabled={busy||Boolean(request.current)} onChange={event=>{try{recovery.write({text:event.target.value,request:null});setText(event.target.value)}catch{setError('Browser recovery storage is unavailable. No message was sent.')}}}/></label><button className="workspace-button" disabled={busy||(!text.trim()&&!request.current)}>{busy?'Saving…':request.current?'Retry same request':'Send message'}</button></form></>}
  <p>Recorded status answers do not call an AI provider. Ask AI creates a shared response; saving a Website proposal requires a separate exact-edit approval.</p>
 </section>
}

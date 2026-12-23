import ChannelReview from '../components/ChannelReview.jsx'
import SharedWorkshop from '../components/SharedWorkshop.jsx'
import DesignerWorkspace from '../components/DesignerWorkspace.jsx'
import GuidedWorkspace from '../components/GuidedWorkspace.jsx'
const PlainDesk=({children})=>children
const mainViews=['Today','Work chat','Projects','Review','Results']
const managerLabels={'Work chat':'Workshop',Review:'Approvals',Results:'Performance'}
import MyHR from '../components/MyHR.jsx'
import TeamWorkshop from '../components/TeamWorkshop.jsx'
import {focusOf,contextText,workshopReference} from '../data/teamWorkshop.js'
import SphereProduction from '../components/SphereProduction.jsx'
import DeliveryDesk from '../components/DeliveryDesk.jsx'
import {Inbox} from './SalesDelivery.jsx'
import {Disposition,Operations} from '../components/PortfolioTools.jsx'
import EmailHandoff from '../components/EmailHandoff.jsx'
import LegacySource from '../components/LegacySource.jsx'
import TeamHandoffs from '../components/TeamHandoffs.jsx'
import SphereDeliveryEvidence from '../components/SphereDeliveryEvidence.jsx'
import TeamOverview from '../components/TeamOverview.jsx'
import TeamViews from '../components/TeamViews.jsx'
import {WorkTools,FileRecovery} from '../hooks/workTools.js'
import {clearWorkingDrafts} from '../hooks/useWorkingDraft.js'
import {defaultConversation,linkedWork,updateLink,queueState} from '../data/teamNavigation.js'
import {useCallback, useEffect, useRef, useState} from 'react'
import {useAuth} from '../context/AuthContext'
import {supabase} from '../lib/supabase'
import {portableBrief,decisionGroups,buildQueue, managerDesignRows, projectsFor, roles, views, visibleQueue, workspaces} from '../data/teamQueue.js'
import {AddActivity, Brief, ProjectWorkMembers} from '../components/ProjectRoleWork.jsx'
import {MarketingManagerProjects} from '../components/MarketingManagerProjects.jsx'
import AssignedDesignCard from '../components/AssignedDesignCard.jsx'
import ProjectDesignerWorkshop from '../components/ProjectDesignerWorkshop.jsx'
import TeamCollaboration from '../components/TeamCollaboration.jsx'
import TeamMarketingDelivery from '../components/TeamMarketingDelivery.jsx'
import './teamWorkspace.css'

const button='workspace-button'
const titles={'My Queue':'My Design Queue',Review:'Review Inbox',Results:'Delivery results',Assets:'Linked designs'}
const date=value=>value && new Date(value.length===10?value+'T12:00:00':value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})
const versionLabel=card=>[card.copy_number&&'Copy v'+card.copy_number,card.design_number&&'Design v'+card.design_number].filter(Boolean).join(' · ')
const openLabel={manager:'Overview',studio:'My Day',design:'My Queue'}

// Inspect the server's current account scope only after an access failure.
// A cached design token can remain valid in an old tab after a Sales switch.
async function accountScope(id){
  const {data,error}=await supabase.auth.getUser()
  const meta=data?.user?.app_metadata
  if(error||data?.user?.id!==id||!meta?.sphere_sales_switch||meta.marketing_manager!==true)return null
  return meta.workspace_scope
}

function QueueRecovery({reason,user,refresh,signOut}){
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const lock=useRef(false)
  const sales=reason==='sales'
  async function resume(){
    if(lock.current||!sales||!window.confirm('Return this account to Sphere? Other devices using this account will also switch when they refresh.'))return
    lock.current=true;setBusy(true);setFailed(false)
    try{
      const current=await accountScope(user.id)
      if(current==='sales'){
        const {data,error}=await supabase.rpc('sphere_manager_workspace',{p_workspace:'design'})
        if(error||data!=='design')throw Error()
      }else if(current!=='design')throw Error()
      // This tab already holds the Sphere role. Check access with the real
      // queue again instead of reloading the page and dropping staged files.
      refresh()
    }catch{setFailed(true)}
    finally{lock.current=false;setBusy(false)}
  }
  return <section className="workspace-card tw-recovery" aria-label="Assignment recovery">
    <h2>{sales?'This account is using Sales':reason==='access'?'Check your Sphere access':reason==='expired'?'Your session expired':'Assignments are unavailable'}</h2>
    <p role="alert">{sales?'Switching workspaces affects every device signed in to this account. Return to Sphere to reopen your assignments.':
      reason==='access'?'Sphere could not confirm your assignment access. Check again or sign out and sign back in.':
      reason==='expired'?'Sign in again to reopen your work.':'Check your connection and try again. You can keep this tab open.'}</p>
    {failed&&<p role="alert">Could not switch workspaces. Check again or sign out and sign back in.</p>}
    <div className="tw-line">
      {sales&&<button className={button} disabled={busy} onClick={resume}>{busy?'Returning…':'Return to Sphere'}</button>}
      <button className={button} disabled={busy} onClick={refresh}>Check again</button>
      <button className={button} disabled={busy} onClick={signOut}>Sign out</button>
    </div>
    <p className="tw-recovery-note">Check the conversation for your last message before resending. Reloading the page or signing out clears unsent file selections.</p>
  </section>
}

function usePortfolio(user){
  const [result,set]=useState(null)
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    let live=true, pending=false
    const controller=new AbortController()
    async function load(){
      if(pending) return
      pending=true
      try{
        const {data,error,status}=await supabase.rpc('my_team_queue').abortSignal(controller.signal)
        if(!live)return
        if(status===403||error?.code==='42501'){
          set({error:'access'})
          if(user.app_metadata?.sphere_sales_switch&&user.app_metadata?.marketing_manager===true){
            const scope=await accountScope(user.id).catch(()=>null)
            if(live&&scope==='sales')set({error:'sales'})
          }
        }else if(status===401||error?.code==='PGRST301')set({error:'expired'})
        else if(error||!Array.isArray(data))set({error:'unavailable'})
        else set({projects:data})
      }catch{
        if(live)set({error:'unavailable'})
      }finally{pending=false}
    }
    load()
    const check=()=>{if(!document.hidden) load()}
    window.addEventListener('focus',check)
    const timer=window.setInterval(check,45000)
    return ()=>{live=false;controller.abort();window.removeEventListener('focus',check);window.clearInterval(timer)}
  },[revision,user.id,user.app_metadata?.sphere_sales_switch,user.app_metadata?.marketing_manager])
  return [result,()=>refresh(n=>n+1)]
}

function WorkPlan({row,onSaved}) {
  const {project,card}=row
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  async function save(e){
    e.preventDefault()
    if(lock.current)return
    const input=new FormData(e.currentTarget)
    lock.current=true
    setBusy(true)
    setError('')
    try{
      const {error}=await supabase.rpc('set_team_work_plan',{
        p_project:project.project_id,p_kind:card.kind,p_source:card.id,p_revision:card.revision,
        p_assignee:input.get('writer')||null,p_due:input.get('due')||null,p_priority:input.get('priority'),
      })
      if(error)throw error
      onSaved()
    }catch(error){setError(error.message)}finally{lock.current=false;setBusy(false)}
  }
  return <details className="workspace-card p-4 mt-4">
    <summary data-workshop-action="Assign">Assignment & deadline · {card.assignee?card.owner_name||project.writers.find(w=>w.id===card.assignee)?.name||'Assigned writer':card.shared_manager?'Shared managers':'Automatic'}</summary>
    <form onSubmit={save}>
      <fieldset className="tw-plan" disabled={busy}>
        <label>Writer<select name="writer" defaultValue={card.assignee||''}>
          <option value="">Automatic routing</option>
          {project.writers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
        </select></label>
        <label>Work due<input type="date" name="due" defaultValue={card.deadline||''}/></label>
        <label>Priority<select name="priority" defaultValue={card.priority||'normal'}>
          <option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option>
        </select></label>
        <button className={button}>Save plan</button>
      </fieldset>
      <small>Changing the work deadline keeps the publication date in place.</small>
      {error&&<p role="alert">{error}</p>}
    </form>
  </details>
}

function Workshop({project,actor,proposal,consume,assignment}) {
  return <>
    <ProjectDesignerWorkshop assignment={assignment} project={project} actorId={actor} proposal={proposal} consume={consume}/>
  </>
}

function ExternalBrief({row,blocked,knowledge}){
  const [message,setMessage]=useState('')
  const [draft,setDraft]=useState(null)
  const excerpt=draft?.version===knowledge?.version?draft?.text||'':''
  const edit=text=>setDraft({text,version:knowledge?.version})
  const [confirmed,confirm]=useState(null)
  // Never export discussion, raw context, files, contact details or internal links.
  const approved=knowledge?.version&&knowledge.summary
  const text=portableBrief(row,[versionLabel(row.card),knowledge?.version&&'Plan v'+knowledge.version].filter(Boolean).join(' · '),excerpt)
  const checked=confirmed===text
  async function copy(){
    if(!checked||blocked)return
    try{await navigator.clipboard.writeText(text);setMessage('Brief copied. No information was sent.')}
    catch{setMessage('Clipboard unavailable. Select the preview and copy it manually.')}
  }
  return <details className="workspace-card mt-3 p-4">
    <summary>Copy brief</summary>
    {blocked?<p>Resolve the dependency or refresh the assignment before exporting.</p>:<>
      <p>Use an approved account. Add only material cleared for sharing. Client details and conversations are excluded by default.</p>
      {approved&&<button type="button" className={button} onClick={()=>{
        edit(approved.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+|\+?\d[\d ().-]{7,}\d/gi,'[removed]'))
        confirm(false);setMessage('')
      }}>Use approved team summary</button>}
      <p>Remove names and private details. Paste finished work into the editor on this assignment.</p>
      <label>Approved instructions<textarea className="w-full border rounded p-2" rows={4} value={excerpt}
        onChange={e=>{edit(e.target.value);confirm(false);setMessage('')}}/></label>
      <pre className="whitespace-pre-wrap my-3">{text}</pre>
      <label><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked?text:null)}/> I checked the title and text for permission to share.</label>
      <div><button className={button} type="button" disabled={!checked} onClick={copy}>Copy reviewed text</button></div>
      <p role="status">{message}</p>
    </>}
  </details>
}

function WorkDetail({onDecision,inspectPage,workshops=true,row,actor,route,designRequest,reportEvidence,clearDesign,back,refresh,mode,nextReview,overview,desk=false,assignments,openWork,release}) {
  const [context,setContext]=useState(null)
  const [contextError,failContext]=useState(false)
  const [contextRevision,recheck]=useState(0)
  useEffect(()=>{
    if(!desk&&mode!=='design')return
    const update=e=>{if(e.detail===row.project.project_id)recheck(v=>v+1)}
    window.addEventListener('sphere-delivery-updated',update)
    return ()=>window.removeEventListener('sphere-delivery-updated',update)
  },[desk,mode,row.project.project_id])
  const projectId=row.project.project_id
  useEffect(()=>{
    if(row.direct||row.legacy||(workshops&&!desk&&mode!=='design'))return
    let current=true
    setContext(null);failContext(false)
    supabase.rpc('sphere_card_context',{p_project:projectId,p_kind:row.kind,p_source:row.sourceId})
      .then(({data,error})=>{if(current){setContext(data);failContext(!!error)}}).catch(()=>{if(current)failContext(true)})
    return ()=>{current=false}
  },[projectId,row.kind,row.sourceId,row.direct,row.legacy,desk,workshops,contextRevision,mode,row.card.revision,row.card.copy_number,row.card.design_number])
  const page=context?.page,brand=context?.brand
  const suggestionPair=context?.frame_choice?.status==='review'?context.frame_choice:null
  const sourcePair=suggestionPair||context?.frames
  const frames=sourcePair?.desktop&&sourcePair.mobile&&Object.fromEntries(['desktop','mobile'].map(device=>[device,
    'https://www.figma.com/design/'+context.file+'?node-id='+sourcePair[device].replace(':','-')+'&version-id='+encodeURIComponent(context.version)]))
  const [stage,guide]=focusOf(row,mode)
  const reference=[row.card.title,stage,guide,context?.frame_choice?workshopReference(row.card.brief):row.card.brief,contextText(context)].filter(Boolean).join('\n')
  const [visualBrief,setVisualBrief]=useState(null)
  const [suggestion,setSuggestion]=useState(null)
  const editor=useRef(null)
  const registerEditor=useCallback(fn=>{
    editor.current=fn
    return ()=>{if(editor.current===fn)editor.current=null}
  },[])
  const [focus,setFocus]=useState(()=>queueState(actor,mode,'layout').focus??false)
  function suggest(proposal){
    display(proposal.target==='media'?'Media':'Work')
    setSuggestion(proposal)
    if(desk)showEditor(true)
    else if(!wide)chatRef.current?.close()
    requestAnimationFrame(()=>{
      const preview=document.querySelector('.tw-suggestion')
      preview?.scrollIntoView({block:'center'})
      preview?.querySelector('button')?.focus({preventScroll:true})
    })
  }
  // Commands resolve within this mounted editor. Only the user's explicit
  // action can invoke a control. Recheck readiness after every refresh.
  function action(cmd){
    const name=cmd.action
    if(['Library','Inbox','Projects','My Work','Calendar','Create','WordPress'].includes(name))
      return route(cmd,projectId,row)
    if(name==='Media'&&(!row.design||row.dependency))return route(cmd,projectId,row)
    if(name==='Preview'&&row.design)return route({action:'Library',selection:{project:projectId,kind:row.kind,id:row.sourceId}},projectId,row)
    display(name==='Brief'||name==='Media'?name:'Work')
    if(desk)showEditor(true)
    else if(!wide)chatRef.current?.close()
    window.requestAnimationFrame?.(()=>{
      const pane=designPane.current
      if(!pane)return
      const target=pane.querySelector('[data-workshop-action="'+name+'"]')
      const ready=target&&!target.matches(':disabled')&&initial===snapshot&&!target.closest('[hidden]')
      if(ready&&['SEO','Preview','Work','Assign','Changes'].includes(name)){
        if(!['Assign','Changes'].includes(name)||target.getAttribute('aria-expanded')!=='true'&&!target.parentElement.open)target.click()
      }
      const el=target||pane
      el.scrollIntoView?.({block:'center'})
      if(ready)el.focus({preventScroll:true})
      if(['Save','Submit','Approve','Changes','Assign'].includes(name)&&!ready)
        hint('Check the latest version, required fields and your role. This action is currently unavailable.')
      else hint('')
    })
  }
  function confirmation(name){
    if(!['Save','Submit','Approve'].includes(name)||initial!==snapshot)return
    const target=designPane.current?.querySelector('[data-workshop-action="'+name+'"]')
    if(!target||target.matches(':disabled')||canvas!=='Work'||row.dependency)return
    const label=target.textContent.trim()
    const versions=[row.card.copy_number&&'Copy v'+row.card.copy_number,row.card.design_number&&'Design v'+row.card.design_number].filter(Boolean).join(' · ')
    return {label,versions,run(){
      const check=designPane.current?.querySelector('[data-workshop-action="'+name+'"]')
      if(target!==check||check.matches(':disabled')||label!==check.textContent.trim())return false
      check.click()
      return true
    }}
  }
  const [notice,hint]=useState('')
  const tools={workshops,knowledge:context?.knowledge,action,confirmation,studioScope:[actor,projectId,row.card.id||'general'].join('/'),visualBrief,reference:context?reference:null,desk,suggestion,consume:()=>setSuggestion(null),registerEditor,nextReview,
    readEditor:()=>editor.current?.(),suggest,row,mode,designRequest,overview,refresh,openWork,release}

  const {project,card,design,status,owner,kind,sourceId,calendar}=row
  const [canvas,display]=useState('Work')
  const [editing,showEditor]=useState(false)
  const [drawer,open]=useState(false)
  const [wide,setWide]=useState(()=>window.matchMedia('(min-width: 1050px)').matches)
  const phone=desk&&!wide
  const [reload,reset]=useState(0)
  const savedFrom=useRef(null)
  const chatRef=useRef(null)
  const designPane=useRef(null)
  useEffect(()=>{
    if(!designRequest||!desk||!design||designRequest.key!==row.key)return
    const area=designRequest.area
    showEditor(area!=='Feedback')
    display(area==='Media'&&!row.dependency?'Media':area==='Brief'||row.dependency?'Brief':'Work')
    const frame=window.requestAnimationFrame?.(()=>{
      const el=area==='Feedback'?chatRef.current:designPane.current
      const target=area==='Submit'?el?.querySelector('.cp-bar select'):null
      ;(target||el)?.scrollIntoView?.({block:'nearest'})
      target?.focus?.({preventScroll:true})
    })
    return ()=>window.cancelAnimationFrame?.(frame)
  },[desk,design,designRequest,row.key,!!row.dependency])
  const snapshot=JSON.stringify([card.copy_number,card.design_number,card.design_status,card.ready,card.approved,card.copy_approved,card.designer,card.changes])
  const [initial,setInitial]=useState(snapshot)
  useEffect(()=>{
    if(!desk)return
    function shortcut(e){
      if(e.key.toLowerCase()==='j'&&(e.ctrlKey||e.metaKey)){
        e.preventDefault()
        showEditor(false)
        requestAnimationFrame(()=>chatRef.current?.querySelector('textarea')?.focus())
      }
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[desk,wide])
  useEffect(()=>{
    const media=window.matchMedia('(min-width: 1050px)')
    const change=e=>setWide(e.matches)
    media.addEventListener('change',change)
    return ()=>media.removeEventListener('change',change)
  },[])
  useEffect(()=>{
    if(savedFrom.current && project!==savedFrom.current){savedFrom.current=null;setInitial(snapshot)}
  },[snapshot,project])
  useEffect(()=>{
    if(!wide&&drawer) chatRef.current?.showModal()
  },[wide,drawer])
  const onSaved=()=>{if(design)clearDesign?.();savedFrom.current=project;refresh()}
  function reopen(){setInitial(snapshot);reset(n=>n+1)}
  if(row.direct)return <section className="workspace-card p-4 space-y-3">
    <button className={button} onClick={back}>← Back to queue</button>
    <p>{project.project_name} · Project Work</p>
    <h1 className="workspace-title">{card.title}</h1>
    <p>{status} · {row.due?'Due '+date(row.due):'No deadline'}</p>
    <p>Manager-owned status · Your project manager updates this assignment in Project Work. Any review or publishing steps appear separately when assigned.</p>
  </section>
  if(row.legacy)return <section>
    <button className={button} onClick={back}>← Back to reconciliation</button>
    <h1 className="workspace-title">{card.title}</h1><LegacySource row={row}/>{mode==='manager'&&card.fingerprint&&<Disposition key={card.review?.id||'new'} row={row} refresh={refresh}/>}
  </section>
  const chat=<TeamCollaboration revision={snapshot} projectId={project.project_id} kind={kind} sourceId={sourceId}/>
  return <WorkTools.Provider value={tools}><div className={'tw-detail'+(desk?' tw-desk':'')+(focus&&!desk?' tw-focus':'')}>
    {phone&&<div className="tw-thread-bar">
      <button type="button" onClick={assignments}>← Assignments</button>
      <button type="button" aria-pressed={!editing} onClick={()=>showEditor(false)}>Chat</button>
      <button type="button" aria-pressed={editing} onClick={()=>showEditor(true)}>{mode==='manager'?'Review work':'Editor'}</button>
    </div>}
    <section ref={designPane} hidden={phone&&!editing}>
      {!phone&&<div className="tw-line">
        <button className={button} onClick={back}>{desk?'← Today':'← Back to queue'}</button>
        {wide&&!desk&&<button className={button} onClick={()=>{queueState(actor,mode,'layout',{focus:!focus});setFocus(!focus)}}>{focus?'Show collaboration':'Focus mode'}</button>}
        {!wide&&<button className={button} aria-expanded={drawer} onClick={()=>open(true)}>Chat & activity {row.unread||''}</button>}
      </div>}
      {notice&&<p role="status">{notice}</p>}
      <p className="workspace-eyebrow mt-3">{project.project_name}</p>
      <h1 className="workspace-title">{card.title}</h1>
      <div className="tw-line mt-3"><span className="tw-state">{status}</span>
        {owner&&<span>Next · {owner}</span>}{row.target&&<span className={row.late?'tw-late':''}>{row.lane==='marketing'?'Delivery':'Due'} {date(row.target)}</span>}
        <span>{versionLabel(card)}</span>
      </div>
      {desk&&<><div className="ws-brief"><strong>{stage}</strong> · {row.nextAction||status}
        <p>{guide}</p>{!row.target&&<small>No deadline set</small>}</div>
        <div className="ws-tabs">{['Work','Brief',...(design&&!row.dependency?['Media']:[])].map(tab=>
         <button key={tab} aria-pressed={canvas===tab} onClick={()=>display(tab)}>{tab==='Work'?(design?'Figma & submission':mode==='manager'?'Review & edit':'Editor'):tab}</button>)}</div></>}
      {!workshops&&<>
        {card.design_number&&card.copy_number&&card.matches_copy===false&&<p role="alert" className="tw-note">Design v{card.design_number} needs a check against copy v{card.copy_number}. Keep the prior approval in history.</p>}
        {(suggestionPair||context?.stale)&&<p role="alert">Confirm the current Figma selection before using this brief.</p>}
        {mode==='manager'&&row.dependency&&/^M[0-7]/.test(row.dependency.title)&&<button className={button} onClick={()=>onDecision(projectId,row.dependency.title[1])}>Open prerequisite →</button>}
        {mode==='manager'&&kind==='page'&&<button className={button} onClick={()=>inspectPage(projectId,sourceId)}>Page, staging and QA →</button>}
        <ExternalBrief knowledge={context?.knowledge} key={JSON.stringify([sourceId,projectId,card.title,row.due,card.calendar_date])} row={row} blocked={!!(!context||contextError||suggestionPair||row.dependency||row.blocked||context?.stale||initial!==snapshot)}/>
        <details className="workspace-card p-4 mt-3"><summary>Project brief and design references</summary>
        {contextError?<p role="alert">Project context unavailable.</p>:<p className="whitespace-pre-wrap">{reference}</p>}
        {context?.stale?<p role="alert">Brand selection needs review.</p>:frames&&Object.entries(frames).map(([device,url])=>
          <a className={button} key={device} target="_blank" rel="noreferrer" href={url}>{suggestionPair?'Suggested ':''}{device} ↗</a>)}
        <button className={button} onClick={()=>recheck(v=>v+1)}>Refresh brief</button></details>
      </>}
      {desk&&<section className="tw-brief" hidden={canvas!=='Brief'}>
        {contextError?<p role="alert">Project context unavailable. Check your assignment before continuing.</p>:context?<><p className="whitespace-pre-wrap">{reference}</p>
        <div className="sd-links">{brand?.frames?.map((id,i)=><a key={id} target="_blank" rel="noreferrer" href={'https://www.figma.com/design/'+brand.file_key+'?node-id='+id.replace(':','-')+'&version-id='+encodeURIComponent(brand.file_version)}>Brand source {i+1} ↗</a>)}
        {frames&&Object.entries(frames).map(([device,url])=><a key={device} target="_blank" rel="noreferrer" href={url}>{suggestionPair?'Suggested ':''}{device} ↗</a>)}</div>
        {page&&!frames&&<p>Frame selection needs a manager check.</p>}</>:<p>Opening project context…</p>}
        <button className={button} onClick={()=>recheck(v=>v+1)}>Refresh brief</button>
      </section>}
      {desk&&contextError&&canvas!=='Brief'&&<p role="alert">Project context unavailable. Check Brief before continuing.</p>}
      {desk&&context?.stale&&<p role="alert">Review the approved brand frames before continuing.</p>}
      {calendar&&<div className="tw-delivery-info">
        {card.calendar_date&&<span>{card.public_activity===false?'Activity date':'Publication target'} · {date(card.calendar_date)}</span>}
        {card.deliveries?.map(d=><span key={d.destination}>{d.destination} · {d.state}{d.due?' · '+new Date(d.due).toLocaleString():''}</span>)}
      </div>}
      {card.changes&&<p className="tw-note workspace-action-warning">{card.changes}</p>}
      {initial!==snapshot&&<p role="status" className="tw-note workspace-action-warning">This work has changed. Reopen to compare your working draft with the latest version. <button className={button} onClick={reopen}>Reopen & compare</button></p>}
      <div hidden={desk&&canvas==='Brief'}>
      {workshops&&!desk&&mode==='manager'&&['discovery','plan'].includes(project.intake)&&<SphereProduction key={projectId} id={projectId} team refresh={refresh}/>}
      {mode==='manager'&&project.lanes.includes('manager')&&project.intake!=='discovery'&&!design&&<WorkPlan key={'plan:'+card.revision} row={row} onSaved={refresh}/>}
      {card.brief&&!design&&<p className="tw-note whitespace-pre-wrap">{card.brief}</p>}
      {row.dependency?<p role="status" className="tw-note">Waiting for {row.dependency.title} · {row.dependency.owner||'Manager'}</p>:
       row.inventory?<><p className="tw-note">Assign this item to start production.</p>{mode==='manager'&&card.fingerprint&&<Disposition key={card.review?.id||'new'} row={row} refresh={refresh}/>}
         {kind==='page'&&<SphereDeliveryEvidence projectId={project.project_id} kind={kind} sourceId={sourceId} onChanged={refresh}/>}</>:<div key={'editor:'+reload}>
        {design?<><section hidden={desk&&canvas==='Media'} className="workspace-card mt-4 p-4"><details className="tw-assignment"><summary>Assignment brief</summary><p className="whitespace-pre-wrap">{card.brief}</p></details>
          <AssignedDesignCard onEvidence={reportEvidence} proposal={designRequest?.patch} onBrief={setVisualBrief} matched={frames} projectId={project.project_id} item={card} userId={actor} onSaved={onSaved}/>
        </section>
        {workshops&&<details hidden={desk&&canvas!=='Media'} open={desk||suggestion?.target==='media'||undefined} className="workspace-card mt-4 p-4"><summary>Workshop for this assignment</summary>
          <Workshop key={[actor,projectId,card.kind,card.id].join('/')} assignment={{card,brief:visualBrief,page,brand:context?.stale?null:brand,stale:context?.stale,changed:initial!==snapshot}} project={project} actor={actor} proposal={suggestion} consume={tools.consume}/>
        </details>}</>:<Brief embedded project={project.project_id} kind={kind} id={sourceId} onSaved={onSaved}/>}
        {mode==='manager'&&card.email_activity&&!design&&<EmailHandoff key={[card.id,card.revision,card.execution_state].join('/')} row={row} refresh={refresh}/>}
        {card.email_activity&&mode==='studio'&&<p className="tw-note">Submit the email copy here. Your manager reviews the layout, subscriber list and schedule on this assignment.</p>}
        {calendar&&!card.email_activity&&card.public_activity!==false&&card.item_type!=='task'&&project.lanes.includes('marketing')&&<TeamMarketingDelivery key={[card.revision,card.approved,card.copy_number,card.design_number].join('/')} onChanged={refresh} projectId={project.project_id} kind={kind} sourceId={sourceId}/>}
        {!design&&(kind==='page'||(calendar&&!card.email_activity&&card.public_activity!==false&&card.item_type!=='task'))&&
          <SphereDeliveryEvidence key={[card.revision,card.approved,card.execution_state,card.copy_number,card.design_number].join('/')}
            onChanged={refresh} projectId={project.project_id} kind={kind} sourceId={sourceId}/>}
      </div>}
      </div>
    </section>
    {wide||desk?<aside ref={chatRef} aria-label="Work conversation" hidden={phone&&editing} className={phone?'tw-phone-thread':'tw-chat'}>{chat}</aside>:
      drawer&&<dialog ref={chatRef} aria-label="Work conversation" className="tw-chat" onClose={()=>open(false)}>
        <button className={button} onClick={()=>chatRef.current.close()}>← Return to work</button>
        {chat}
      </dialog>}
  </div></WorkTools.Provider>
}

function Queue({rows,select,view,filtered,reset,empty,grouped}) {
  if(!rows.length)return <section className="workspace-card p-6">
    <h2>{filtered?'No matching work':empty?'No assignments yet':view==='Review'?'Reviews complete':'All caught up'}</h2>
    {filtered?<button className={button} onClick={reset}>Clear filters</button>:
      <p className="workspace-description">{empty?'Assigned work will appear here once the project manager adds it.':'New assignments and changes will appear here automatically.'}</p>}
  </section>
  if(grouped){
    const groups=new Map()
    for(const r of rows){
      if(!groups.has(r.group))groups.set(r.group,[])
      groups.get(r.group).push(r)
    }
    return [...groups].map(([label,items])=><section className="tw-group" key={label}>
      <h2>{label} <small>{items.length}</small></h2>
      {items.every(r=>r.dependency)?<>
        {decisionGroups([],items).map(g=><details className="workspace-card p-4" key={g.key}>
          <summary>{g.project.project_name} · {g.title} · {g.items.length} items</summary>
          <Queue rows={g.items} select={select} view={view}/>
        </details>)}
        {items.filter(r=>!/^M[0-7]\b/.test(r.dependency.title)).map(r=><Queue key={r.key} rows={[r]} select={select} view={view}/>)}
      </>:<Queue rows={items} select={select} view={view}/>}
    </section>)
  }

  return <div className="tw-rows workspace-card">{rows.map(row=>
    <button key={row.key} onClick={()=>select(row.key)} className="tw-row">
      <span><small>{row.project.project_name} {row.card.priority&&row.card.priority!=='normal'&&' · '+row.card.priority}</small>
        <strong>{row.card.title}</strong>
        <small>{versionLabel(row.card)} {row.unread>0&&<b>{row.unread} unread {row.mentions>0&&' · @'+row.mentions}</b>}</small>
        {row.card.deliveries?.map(d=><small key={d.destination}>{d.destination} · {d.state} · {new Date(d.due).toLocaleString()}</small>)}
      </span>
      <span><span className="tw-state" data-tone={row.changesDue||row.blocked?'warning':row.done?'success':''}>{row.status}</span>
        <small>{row.nextAction===row.status?'Next · '+row.owner:row.nextAction}</small></span>
      <span className={row.late?'tw-late':''}>
        {view==='Calendar'&&row.card.calendar_date&&<small>Calendar · {date(row.card.calendar_date)}</small>}
        {row.target?(row.late?'Overdue · ':!row.direct&&row.lane==='marketing'?'Delivery · ':'Due · ')+date(row.target):'No deadline'}
      </span>
    </button>
  )}</div>
}

function WorkChatDelivery({project,actor,rows,select}){
  const [show,setShow]=useState(false)
  function open(id){
    const item=rows.find(r=>r.kind==='page'&&r.sourceId===id&&r.project.project_id===project.project_id)
    if(!item||item.legacy||item.direct)return false
    select(item.key);setShow(false)
  }
  return <section className="my-3">
    <button type="button" className={button} aria-expanded={show} onClick={()=>setShow(!show)}>
      {show?'Back to conversation':'Website delivery & connections'} · {project.project_name}
    </button>
    {show&&<DeliveryDesk id={project.project_id} name={project.project_name} actor={actor} open={open}/>}
  </section>
}

function DesignOverview({projects,rows,open,plan,operations}){
  return <section aria-label="Design work by project">
    {!projects.length&&<p>No assigned projects.</p>}
    {projects.map(p=>{
      const items=managerDesignRows(p,rows)
      const pipeline=p.pipeline
      const upcoming=items.filter(x=>!x.done)
      const source=pipeline?.brand_source
      return <section key={p.project_id} className="workspace-card p-4 mb-4">
        <div className="tw-line"><h2>{p.project_name}</h2>
          <span>{upcoming.length} pending · {items.length-upcoming.length} completed or closed</span></div>
        <p>{pipeline?.next||'Check the production plan for the next milestone.'}</p>
        {pipeline&&<p className="workspace-description">{source==='changed'?'Figma guidance needs a refresh':
          pipeline.figma_linked?source==='external'?'Figma linked · No approved Figma guide':'Figma guide · v'+source:'Figma file not linked'}</p>}
        <div className="tw-line my-3">
          <button className={button} onClick={()=>plan(p.project_id)}>Open production plan</button>
          <button className={button} onClick={()=>operations(p.project_id)}>Figma and delivery</button>
        </div>
        {!items.length&&<p>No design assignments yet. After brand direction is approved, hand off the identity brief for logos, colours, typography and reusable assets.</p>}
        {items.map(x=>{
          const body=<><span><strong>{x.title}</strong><small>{x.who}</small></span>
            <span>{x.state}</span><span>{x.due?'Due · '+date(x.due):'No deadline'}</span></>
          return x.key?<button key={x.id} className="tw-row" onClick={()=>open(x.key)}>{body}</button>:
            <div key={x.id} className="tw-row">{body}</div>
        })}
      </section>
    })}
  </section>
}

function ProjectConversation({actor,mode,route,project,overview,refresh,openWork,release}){
  const id=project.project_id
  const slot='project-chat/'+id
  const [source]=useState(()=>queueState(actor,mode,slot).source||crypto.randomUUID())
  useEffect(()=>{queueState(actor,mode,slot,{source})},[actor,mode,slot,source])
  return <div className="tw-project-thread">
    <h2>{project.project_name} · Private project chat</h2>
    <WorkTools.Provider value={{mode,topic:true,overview,refresh,openWork,release,action:cmd=>route(cmd,id)}}>
      <TeamCollaboration projectId={id} kind={'workshop_'+mode} sourceId={source}/>
    </WorkTools.Provider>
  </div>
}

function Workspace({workshops,projects,mode,actor,refresh,mobileMenu,closeMenu}) {
  const [link]=useState(linkedWork)
  const [returnProject]=useState(()=>{
   if(mode!=='manager'||typeof window==='undefined')return ''
   const url=window.location
   return url&&new URLSearchParams(url.search).has('connector')?url.pathname?.split('/projects/')[1]?.split('/')[0]||'':''
  })
  const [screen,show]=useState(returnProject?'Operations':link.mode===mode&&['Today','Work chat','Strategy','Calendar',...views[mode]].includes(link.screen)?link.screen:'Today')
  const [initial,launch]=useState('')
  const [homeKey,resetHome]=useState(0)
  const [more,setMore]=useState(false)
  const [shelf,showShelf]=useState(null)
  const [designRequest,requestDesign]=useState(),[evidence,reportEvidence]=useState()
  function openDesign(target,request){
    if(mode!=='design'||!target.design||!rows.some(r=>r.key===target.key))return
    openDesk(target.key)
    requestDesign({...request,key:target.key})
  }
  const [milestone,focusStep]=useState('')
  const [focusPage,pointTo]=useState('')
  const [collapsed,collapse]=useState(false)
  const [saved]=useState(()=>queueState(actor,mode,screen))
  const [browsing,browse]=useState(false)
  const [privateProject,pinProject]=useState('')
  const [key,pick]=useState(link.mode===mode?link.key:'')
  const [scope,choose]=useState(returnProject|| (saved.scope&&(!key||key.split('/')[1]===saved.scope)?saved.scope:
    !key&&screen==='Today'&&projectsFor(projects,mode).length===1?projectsFor(projects,mode)[0].project_id:''))
  const [query,search]=useState(screen==='Work chat'?'':saved.query||'')
  const [filter,narrow]=useState(saved.filter||'')
  const [calendar,setCalendar]=useState(saved.calendar||{})
  const scroll=useRef(saved.scroll||0)
  const assigned=projectsFor(projects,mode)
  const project=assigned.find(p=>p.project_id===scope)
  const scoped=project?[project]:scope?[]:assigned
  const rows=buildQueue(scoped,mode,actor)
  const row=rows.find(r=>r.key===key)
  const nav=['Today',...(!workshops?['Strategy',...(mode==='design'?['Calendar']:[])]:[]),...views[mode].slice(0,1),'Work chat',...views[mode].slice(1)].filter(v=>v!=='Workshop'&&(v!=='Content'||assigned.some(p=>p.lanes.includes('content'))))
  const standardHome=openLabel[mode]
  const classicView=mode==='design'&&screen==='Workshop'?'Work chat':nav.includes(screen)?screen:nav[0]
  const view=!workshops&&['Today','Work chat','Workshop'].includes(classicView)?standardHome:classicView
  const manager=mode==='manager'
  const operations=manager&&view==='Operations'
  const special=['Projects','Strategy','Team','Workshop'].includes(view)
  const inbox=visibleQueue(rows,view,query,filter)
  const metrics=[
    ...(manager?[['review','To review']]:[]),
    ['attention','Changes, overdue or blocked'],
    ...(mode!=='design'?[['delivery','Delivery queue']]:[]),
    ['messages','Unread threads'],
  ]
  useEffect(()=>{
    function restore(){
      const target=linkedWork()
      if(target.mode&&target.mode!==mode)return
      showShelf(null)
      const page=['Today','Work chat','Strategy','Calendar',...views[mode]].includes(target.screen)?target.screen:'Today'
      const state=queueState(actor,mode,page)
      pinProject('');browse(false);launch('');show(page);pick(target.key||'');choose(target.key&&state.scope!==target.key.split('/')[1]?'':state.scope||'')
      search(page==='Work chat'?'':state.query||'');narrow(state.filter||'');setCalendar(state.calendar||{})
      scroll.current=state.scroll||0
    }
    window.addEventListener('popstate',restore)
    return ()=>window.removeEventListener('popstate',restore)
  },[actor,mode])
  useEffect(()=>{
    queueState(actor,mode,view,{scope,query,filter,calendar,scroll:scroll.current})
  },[actor,mode,view,scope,query,filter,calendar,key])
  useEffect(()=>{
    window.scrollTo?.(0,key?0:scroll.current)
  },[key,view])
  function select(id){
    if(!key&&id)scroll.current=window.scrollY||0
    pinProject('');browse(!id&&view==='Work chat');pick(id);updateLink(mode,view,id)
  }
  function inspectPage(id,page){
    choose(id);navigate('Operations');pointTo(page)
  }
  function onDecision(id,step){choose(id);navigate('Operations');focusStep(step)}
  function navigate(v){focusStep('');showShelf(null);pointTo('');pinProject('');browse(false);setMore(false);if(v==='Today')resetHome(n=>n+1);launch('');scroll.current=0;show(v);pick('');search('');narrow('');updateLink(mode,v,'')}
  function today(id,action=''){
    navigate('Today');choose(id);launch(action)
  }
  function openDesk(id){
    const item=rows.find(r=>r.key===id)||sharedRows.find(r=>r.key===id)
    const screen=!workshops||item?.direct||item?.legacy?openLabel[mode]:'Work chat'
    launch('');choose(id.split('/')[1]);show(screen);search('');narrow('');pick(id);updateLink(mode,screen,id)
  }
  const chatRows=rows.filter(r=>!r.legacy&&!r.direct&&(!r.inventory||mode==='manager')&&(!r.done||r.key===key))
  const chatSlot='last-chat/'+(scope||'all')
  const opening=view==='Work chat'&&!browsing&&!key&&(!query||!!privateProject)
  const active=chatRows.find(r=>r.key===key) ||
    (opening&&!privateProject?defaultConversation(chatRows,queueState(actor,mode,chatSlot).key):undefined)
  const activeKey=active?.key
  // Pin the first choice. A refresh or queue reorder must never move a draft
  // into another assignment. A stale deep link must stay unavailable.
  useEffect(()=>{
    if(view!=='Work chat'||!activeKey)return
    queueState(actor,mode,chatSlot,{key:activeKey})
    if(!key){
      pick(activeKey)
      updateLink(mode,view,activeKey,true)
    }
  },[actor,mode,view,key,chatSlot,activeKey])
  const fallback=opening&&!active?(privateProject?scoped.find(p=>p.project_id===privateProject):scoped[0]):null
  const fallbackId=fallback?.project_id
  useEffect(()=>{
    if(fallbackId&&!privateProject)pinProject(fallbackId)
  },[fallbackId,privateProject])
  const matches=chatRows.filter(r=>query==='Writer needed'?r.assignment:
    [r.card.title,r.project.project_name,r.status,r.owner].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const projectRows=rows.filter(r=>r.project===((view==='Work chat'?active:row)?.project||fallback)&&!r.done&&!r.inventory&&!r.legacy)
  const overview=manager?{active:projectRows.length,overdue:projectRows.filter(r=>r.late).length,
    review:projectRows.filter(r=>r.review).length,blocked:projectRows.filter(r=>r.blocked).length,
    priorities:projectRows.slice(0,6).map(r=>[r.card.title,r.status,r.owner,r.target])}:null
  const next=inbox.find(r=>r.review&&r.key!==key)
  function openWork(id,item) {
    const target=[mode,id,item.kind,item.id].join('/')
    scroll.current=0
    refresh();choose(id);show(openLabel[mode]);search('');narrow('');pick(target)
    updateLink(mode,openLabel[mode],target)
  }

  function changeProject(id){choose(id);navigate(view)}
  function enterProject(id){choose(id);navigate(openLabel[mode])}
  function add(id){refresh();select([mode,project.project_id,'project_task',id].join('/'))}
  const directoryView=manager&&view==='Projects'
  const projectPicker=<select className={button} aria-label="Project" value={scope} onChange={e=>changeProject(e.target.value)}>
            <option value="">{manager?'All assigned projects':'All my projects'}</option>
            {assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
          </select>
  const guided=manager&&(active?.project||fallback||project)
  const designProject=mode==='design'&&(active?.project||fallback||project)
  const Desk=guided?GuidedWorkspace:designProject?DesignerWorkspace:PlainDesk
  const designProps=designProject?{designProject,designRows:rows,activeDesign:active,openDesign,evidence}:{}
  useEffect(()=>{
    if(designRequest&&(view!=='Work chat'||designRequest.key!==activeKey))requestDesign(undefined)
  },[view,activeKey,designRequest])
  const menu=manager?[...mainViews.filter(v=>nav.includes(v)),...nav.filter(v=>!mainViews.includes(v))]:mode==='design'?['Today','Work chat',...nav.filter(v=>v!=='Today'&&v!=='Work chat')]:nav
  const sharedRows=shelf?buildQueue(assigned,mode,actor):[]
  function route(cmd,id,source){
    const action=cmd.action
    const p=assigned.find(x=>x.project_id===id)
    if(['Library','Projects','Inbox'].includes(action)){
      if(!assigned.length&&manager)return navigate('Projects')
      const matches=cmd.query&&assigned.filter(x=>x.project_name.toLowerCase()===cmd.query.toLowerCase())
      const match=matches?.length===1&&matches[0]
      showShelf({...cmd,query:match?'':cmd.query,project:match?.project_id||id||'',key:crypto.randomUUID()})
      return
    }
    if(!p&&action!=='My Work'){today('','pick');return}
    if(action==='My Work'){today(id||'');return}
    if(action==='Brief'||action==='SEO'||action==='Preview'||action==='Activity'||action==='Discussion'){
      route({action:'Projects'},id);return
    }
    if(action==='WordPress'&&manager){inspectPage(id,source?.kind==='page'?source.sourceId:undefined);return}
    if(action==='Media'&&mode==='design'){today(id,'media');return}
    if(action==='Create'&&manager){today(id,'plan');return}
    if((action==='Calendar'||action==='Create')&&nav.includes('Calendar')){
      choose(id);navigate('Calendar');return
    }
    if(action==='Assign'&&manager){choose(id);navigate('Overview');narrow('assignment');return}
    if(['Changes','Approve'].includes(action)&&manager){choose(id);navigate('Review');return}
    if(['Save','Submit','Work'].includes(action)){choose(id);navigate('Work chat');browse(true);return}
    route({action:'Projects',query:source?.card.title||cmd.query},id)
  }
  const current=(view==='Work chat'?active:row)
  const selectedProject=project?.project_id||current?.project.project_id||fallback?.project_id||''
  const isWorkshop=workshops&&(view==='Today'||view==='Work chat')
  const primary=[standardHome,'Projects','Calendar',...(manager?['Review']:[]),'Assets']
  const sections=[...primary,...(more?['Strategy',...(manager?['Operations','Team','Results','Design queue','Inventory','Reconcile']:[])]:[])]
  const labels={[standardHome]:'My Work',Review:'Reviews',Operations:'Website & planning',Results:'Performance'}
  return <div className={'tw-body'+(isWorkshop?' ws-shell':'')+(collapsed?' ws-compact':'')}>
    {workshops&&<>
    <button className="ws-collapse" aria-label="Toggle sidebar" aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>{collapsed?'☰':'◧'}</button>
    {shelf&&<SharedWorkshop key={shelf.key} request={shelf} assigned={assigned} rows={sharedRows} mode={mode} route={route} active={current}
      close={()=>showShelf(null)} open={target=>{
        showShelf(null)
        if(current?.key!==target)openDesk(target)
      }}/>}
    <nav aria-label="Workspace" onClick={e=>{if(mobileMenu&&e.target.closest('button'))closeMenu()}} className={'tw-nav sw-nav'+(mobileMenu?' sw-account-open':'') +(manager||mode==='design'?' gw-menu':'')+(more?' tw-expanded':'')}>
      <button className="sw-new" onClick={()=>today(selectedProject||(assigned.length===1?assigned[0].project_id:''),selectedProject||assigned.length===1?'workshop':'pick')}>＋ New chat</button>
      <button aria-current={view==='Today'?'page':undefined} onClick={()=>today(scope)}>My Work</button>
      <button onClick={()=>route({action:'Projects'},'')}>Projects</button>
      <button onClick={()=>route({action:'Library'},selectedProject)}>Library</button>
      <button onClick={()=>route({action:'Inbox'},'')}>Inbox</button>
      {menu.filter(v=>v!=='Today').map(v=><button key={v} className="tw-secondary" aria-current={view===v?'page':undefined} onClick={()=>navigate(v)}>
        {v==='Projects'?(manager?'Project setup':'Project list'):v==='Assets'?'Linked designs':manager&&managerLabels[v]?managerLabels[v]:mode==='design'&&v==='Work chat'?'Workshop':v==='My Day'?'Assignments':v}{v==='Review'&&<span>{rows.filter(r=>r.review).length}</span>}</button>)}
      <button className="tw-more" aria-expanded={more} onClick={()=>setMore(!more)}>{more?'Less ↑':'More ↓'}</button>
      {isWorkshop&&!!assigned.length&&<div className="ws-projects"><small>Projects</small>
        {assigned.map(p=><button key={p.project_id} aria-pressed={scope===p.project_id} onClick={()=>view==='Work chat'?changeProject(p.project_id):today(p.project_id)}>
         <span>{p.project_name.slice(0,1)}</span>{p.project_name}</button>)}</div>}
    </nav></>}
    {!workshops&&<nav aria-label="Workspace" className="tw-nav tw-core">
      {sections.map(name=><button key={name} aria-current={view===name?'page':undefined} onClick={()=>{navigate(name);closeMenu()}}>
        {labels[name]||name}{name==='Review'&&<span>{rows.filter(r=>r.review).length}</span>}
      </button>)}
      <button aria-label="Notifications" title="Unread assignment threads" onClick={()=>{navigate(standardHome);narrow('messages');closeMenu()}}>🔔 <span>{rows.filter(r=>r.unread&&!r.inventory&&!r.legacy).length}</span></button>
      <button aria-expanded={more} onClick={()=>setMore(!more)}>{more?'Less':'More'}</button>
    </nav>}
    <div className="tw-main">
      {!workshops&&view==='Operations'&&project&&<p className="workspace-card p-4">Use the website library for approved layouts. For a new layout, attach the design pair and page brief in Work. Check the staging preview and QA before authorizing release.</p>}
      {view==='Today'?(scope&&!project?<button className={button} onClick={()=>today('')}>Project unavailable · Show all projects</button>:
       <TeamWorkshop key={[scope,initial,homeKey].join('/')} {...{actor,mode,rows,project,assigned,navigate,refresh,initial,route}} choose={today} open={openDesk} inspectPage={inspectPage} openDesign={openDesign}
        media={mode==='design'&&project?<Workshop project={project} actor={actor}/>:null}/>):view==='Work chat'?<Desk {...designProps} key={guided?.project_id||designProject?.project_id||mode} id={guided?.project_id} kind={active?.kind} sourceId={active?.sourceId} refresh={refresh}
        openWork={(c,area)=>['brand','keywords','wordpress'].includes(area)?inspectPage(guided.project_id,c?.id):openDesk([mode,guided.project_id,c.kind,c.id].join('/'))} release={()=>{choose(guided.project_id);navigate('Operations')}}>
        <div className="tw-line tw-chat-heading">
         <h1 className="workspace-title">{manager||mode==='design'?'Workshop':'Work chat'}</h1>
         <select className={button} aria-label="Work chat project" value={scope} onChange={e=>changeProject(e.target.value)}>
          <option value="">All my projects</option>{assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
         </select>
        </div>
        {project&&<button className="tw-new-chat" onClick={()=>today(scope,'workshop')}>＋ New project chat</button>}
        <div className={'tw-chat-list'+(active?' has-active':fallback?' has-project-chat':'')}>
         <section aria-label="Pending assignments">
          <input aria-label="Find an assignment" placeholder="Find an assignment" type="search" value={query} onChange={e=>search(e.target.value)}/>
          {matches.map(r=>
            <button className="tw-pick" key={r.key} title={r.card.title+' · '+r.status} aria-pressed={r===active} onClick={()=>select(r.key)}>
             <small>{r.project.project_name}{r.owner?' · '+r.owner:''}</small><strong>{r.card.title}</strong>
             <span className={r.late?'tw-late':''}>{r.status}{r.target?' · '+date(r.target):''}</span>
            </button>)}
          {(active||fallback)&&query&&!matches.length&&<p role="status">No matching assignments.</p>}
         </section>
         <section>{active?<WorkDetail route={route} key={active.key} desk row={active} clearDesign={()=>requestDesign(undefined)} reportEvidence={reportEvidence} designRequest={designRequest?.key===active.key?designRequest:null} openWork={c=>openWork(active.project.project_id,c)} release={()=>{choose(active.project.project_id);navigate('Operations')}} mode={mode} actor={actor} overview={overview} refresh={refresh}
          back={()=>today(scope)} assignments={()=>select('')} nextReview={manager&&chatRows.some(r=>r.review&&r!==active)?()=>select(chatRows.find(r=>r.review&&r!==active).key):undefined}/>:
          <>{fallback&&<ProjectConversation route={route} key={fallback.project_id} actor={actor} mode={mode} project={fallback} overview={overview} refresh={refresh} openWork={c=>openWork(fallback.project_id,c)} release={()=>{choose(fallback.project_id);navigate('Operations')}}/>}
          {browsing&&!query&&<button className="tw-new-chat" onClick={()=>browse(false)}>Return to chat</button>}
          {!fallback&&(key||!matches.length||privateProject)&&<p role="status">{key||privateProject?'Conversation unavailable. Select another item.':query?'No matching assignments.':project?'No pending work.':'No pending work. Choose a project to start a chat.'}</p>}
          {mode==='design'&&project&&<Workshop key={project.project_id} project={project} actor={actor}/>}</>}
         </section>
        </div>
        {manager&&(project||active)&&<WorkChatDelivery key={(project||active.project).project_id} project={project||active.project} actor={actor} rows={rows} select={select}/>}
      </Desk>:row?<WorkDetail onDecision={onDecision} inspectPage={inspectPage} workshops={workshops} route={route} key={key} row={row} mode={mode} overview={overview} nextReview={manager&&next?()=>select(next.key):undefined} actor={actor} back={()=>select('')} refresh={refresh}/>:<>
        <div className="tw-line">
          <h1 className="workspace-title">{!workshops&&labels[view]||titles[view]||view}</h1>
          {!directoryView&&projectPicker}
        </div>
        {key&&<p role="status">This assignment is no longer available here. <button className={button} onClick={()=>select('')}>Return to queue</button></p>}
        <TeamHandoffs rows={rows} mode={mode} select={select}/>
        {scope&&!project&&<p role="status">Project unavailable. <button className={button} onClick={()=>changeProject('')}>Show all my projects</button></p>}

        {directoryView&&<MarketingManagerProjects onOpenWork={openWork} onCreated={()=>{refresh();choose('')}}/>}
        {directoryView&&<Inbox key={actor} refresh={refresh}/>}
        {directoryView&&<div className="tw-line mt-5"><h2>Assigned workspaces</h2>{projectPicker}</div>}
        {special&&<div className="tw-projects">{scoped.map(p=>
          <section key={p.project_id} className="workspace-card p-4">
            <h2>{p.project_name}</h2>
            {view==='Strategy'?(project?<ChannelReview key={p.project_id} project={p.project_id}/>:<button className={button} onClick={()=>choose(p.project_id)}>Review channel strategies</button>):view==='Workshop'?<Workshop project={p} actor={actor}/>:
              view==='Team'?<ProjectWorkMembers project={p.project_id}/>:<>
                <p>{rows.filter(r=>r.project===p&&!r.done&&!r.inventory&&!r.legacy).length} active · {rows.filter(r=>r.project===p&&!r.inventory&&!r.legacy&&r.late).length} overdue</p>
                <button className={button} onClick={()=>enterProject(p.project_id)}>Open work</button>
                {!workshops&&<><button className={button} onClick={()=>{choose(p.project_id);navigate('Strategy')}}>Strategy & results</button>
                <button className={button} onClick={()=>{choose(p.project_id);navigate('Calendar')}}>Calendar</button></>}
                {manager&&<button className={button} onClick={()=>{choose(p.project_id);navigate('Operations')}}>Project operations</button>}
              </>}
          </section>)}</div>}
        {manager&&operations&&project&&<SphereProduction key={'production'+scope+milestone} focus={milestone} queueRows={rows} expanded={!!milestone&&milestone!=='recurring'} id={scope} team refresh={refresh}
          openWork={c=>openWork(scope,c)}/>}
        {manager&&operations&&project&&<DeliveryDesk key={scope} id={scope} focusPage={focusPage} name={project.project_name} actor={actor}
          open={id=>{
            const item=rows.find(r=>r.kind==='page'&&r.sourceId===id&&r.project.project_id===scope&&!r.legacy&&!r.direct)
            if(!item)return false
            show('Work chat');pick(item.key);search('');narrow('');updateLink(mode,'Work chat',item.key)
          }}/>}
        {manager&&(operations||view==='Results')&&<Operations initialTool={milestone==='recurring'?'Recurring work':undefined} key={scope+view+milestone} results={view==='Results'} project={project} projects={assigned} chooseProject={changeProject} refresh={refresh}/>}
        {manager&&view==='Design queue'&&<DesignOverview projects={scoped} rows={rows} open={openDesk}
          plan={id=>workshops?today(id,'plan'):(choose(id),navigate('Operations'))} operations={id=>{choose(id);navigate('Operations')}}/>}
        {!special&&!operations&&view!=='Results'&&view!=='Design queue'&&<>
          {manager&&view===openLabel[mode]&&<div className="tw-line">
           <button className={button} onClick={()=>{if(workshops){navigate('Work chat');search('Writer needed')}else{search('');narrow('assignment')}}}>Assign writers · {rows.filter(r=>r.assignment&&!r.legacy&&!r.inventory).length}</button>
           <button className={button} onClick={()=>navigate('Operations')}>Website delivery & connections</button>
          </div>}
          {view===openLabel[mode]&&!query&&(!filter||manager&&['blocked','at-risk','attention','waiting'].includes(filter))&&<TeamOverview onDecision={onDecision} rows={rows} projects={scoped} mode={mode} select={select} chooseProject={changeProject} filter={(id,projectId)=>{if(projectId)choose(projectId);narrow(id)}}/>}
          {view===openLabel[mode]&&<div className="tw-metrics">
            {metrics.map(([id,label])=><button key={id} className="workspace-metric" aria-pressed={filter===id} onClick={()=>narrow(filter===id?'':id)}>
              <strong>{visibleQueue(rows,view,'',id).length}</strong>{label}
            </button>)}
          </div>}
          {view==='Calendar'&&manager&&project&&<button className={button} onClick={()=>onDecision(scope,'recurring')}>Manage recurring work</button>}
          {view==='Calendar'&&(project?.lanes.includes('marketing')
            ? <AddActivity key={project.project_id} project={project.project_id} onSaved={add}/>
            : !project&&assigned.some(p=>p.lanes.includes('marketing'))&&<p className="workspace-description">Select a project to add a calendar entry.</p>)}
          <div className="tw-line tw-search">
            <input aria-label="Search work" type="search" placeholder="Find work, people or projects" value={query} onChange={e=>search(e.target.value)}/>
            <span role="status">{inbox.length} items</span>
            {view===openLabel[mode]&&<button className={button} aria-pressed={filter==='all'} onClick={()=>narrow(filter?'':'all')}>{filter?'Clear filter':'All work'}</button>}
          </div>
           {['Calendar','Assets','Results'].includes(view)?<TeamViews rows={inbox} view={view} select={select} mode={mode} actor={actor} calendar={calendar} setCalendar={setCalendar}/>:
            <Queue rows={inbox} select={select} view={view} filtered={Boolean(query||filter)} reset={()=>{search('');narrow('')}} empty={!rows.length} grouped={view===openLabel[mode]&&!query&&(!filter||['blocked','at-risk','attention','waiting'].includes(filter))}/>}
        </>}
      </>}
    </div>
  </div>
}

export default function TeamWorkspace({switcher,workshops=false}={}){
  const {user,signOut}=useAuth()
  return <TeamSession key={user.id} {...{switcher,user,signOut,workshops}}/>
}

function TeamSession({switcher,user,signOut,workshops}){
  const [result,refresh]=usePortfolio(user)
  const [selections]=useState(()=>new Map())
  function leave(){selections.clear();clearWorkingDrafts(user.id);signOut()}
  const [choice,choose]=useState(()=>linkedWork().mode||'')
  useEffect(()=>{
    const restore=()=>choose(linkedWork().mode||'')
    window.addEventListener('popstate',restore)
    return ()=>window.removeEventListener('popstate',restore)
  },[])
  const projects=result?.projects||[]
  const modes=workspaces(projects,user.app_metadata?.marketing_manager===true)
  const mode=modes.includes(choice)?choice:modes[0]
  const [menu,setMenu]=useState(false)
  const [dark,theme]=useState(()=>{
    try{return (localStorage.getItem('anka:workshop:theme')||document.documentElement?.dataset?.theme)==='dark'}catch{return false}
  })
  function swapTheme(){
    theme(!dark)
    try{localStorage.setItem('anka:workshop:theme',dark?'light':'dark')}catch{/* Session only */}
  }
  return <main className="team-workspace" data-core={!workshops||undefined} data-workshop-theme={dark?'dark':'light'}>
    <header className="tw-top">
      <strong>Anka <span>Sphere</span></strong>
      {modes.length===1?<span>{roles[mode]}</span>:modes.length>1&&<select className={button} aria-label="Workspace role" value={mode} onChange={e=>{choose(e.target.value);updateLink(e.target.value,'Today','')}}>
        {modes.map(m=><option key={m} value={m}>{roles[m]}</option>)}
      </select>}
      <button className="workspace-button tw-menu" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?'Close':'Menu'}</button>
      <div className={'tw-account'+(menu?' tw-expanded':'')}>
      {result?.error!=='sales'&&switcher}
      <button className={button} aria-label="Switch colour theme" onClick={swapTheme}>{dark?'Light':'Dark'}</button>
      <MyHR/><button className={button} onClick={refresh}>Refresh</button>
      <button className={button} onClick={leave}>Sign out</button>
      </div>
    </header>
    <FileRecovery.Provider value={selections}>
    {!result?<p role="status" className="p-6">Loading work…</p>:result.error?<QueueRecovery reason={result.error} user={user} refresh={refresh} signOut={leave}/>:
     !mode?<p className="p-6">No active project assignments.</p>:
       <Workspace workshops={workshops} key={user.id+mode} {...{projects,mode,refresh}} actor={user.id} mobileMenu={menu} closeMenu={()=>setMenu(false)}/>}
    </FileRecovery.Provider>
  </main>
}

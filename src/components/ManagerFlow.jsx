import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {requestedCard,workSuggestion,managerGuidance,fromAnswer,pipeline,planPrompt,proposedReferences,readyPlan,starterPlan} from '../data/managerFlow.js'
import {planInput} from '../data/managerSetup.js'
import {discoveryGaps,proposedPlan,schedule} from '../data/sphereProduction.js'
import ServicePlanner,{PlanPreview} from './ServicePlanner.jsx'
import {ManagerResearch,Discovery,Decisions,Batches,Plan} from './SphereProduction.jsx'
import './managerSetup.css'
import './managerFlow.css'

const button='workspace-button',primary=button+' workspace-button-primary'
const panels={goal:'Goal & Discovery',review:'Execution plan',progress:'Progress',work:'Assignments',decide:'Approvals',batch:'Page batches',policy:'Order & exceptions',release:'Release'}
async function rpc(name,id,action,input={}){
 const {data,error}=await supabase.rpc(name,{p_project:id,p_action:action,p_input:input})
 if(error)throw Error(error.code==='42501'||error.message==='insufficient_privilege'?'Manager access could not be verified. Check that this account is in Sphere and assigned to the project, then retry.':error.message)
 return data
}

function Sequence({s,submit}){
 const policy=s.decisions.workflow||{mode:'enforced'}
 const [mode,change]=useState(policy.mode),[target,choose]=useState(policy.target||''),[reason,explain]=useState('')
 const options=s.cards.filter(c=>s.earlyOptions.includes(c.id))
 return <>
  <p>Enforced holds research until identity review. Guided allows preparatory research in parallel. Override opens one research task early. Assignment dependencies, approvals, design and release checks always apply.</p>
  <label>Order<select value={mode} onChange={e=>change(e.target.value)}>
   <option value="enforced">Enforced</option><option value="guided">Guided</option>
   <option value="override" disabled={!options.length}>Manager override</option>
  </select></label>
  {!options.length&&<p>To enable an exception, include a research task without design in the plan.</p>}
  {mode==='override'&&<label>Start early<select value={target} onChange={e=>choose(e.target.value)}>
    <option value="">Choose research</option>{options.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
  </select></label>}
  <label>Reason for the change<textarea maxLength={600} value={reason} onChange={e=>explain(e.target.value)}/></label>
  <button className={primary} type="button" disabled={reason.trim().length<10||mode==='override'&&!target}
   onClick={()=>submit('policy',{reason,mode,...mode==='override'?{target}:{}},'Apply '+mode+' order and record this reason?')}>Confirm order</button>
  {s.events.filter(e=>e.operation==='policy').map(e=><p key={e.revision}>v{e.revision} · {s.catalog.reviewers.find(w=>w.id===e.actor)?.name||'Manager'} · {new Date(e.created_at).toLocaleDateString()} · {e.policy.mode} {s.cards.find(c=>c.id===e.policy.target)?.title} · {e.policy.reason}</p>)}
 </>
}

function Assignments({s,submit,openWork,request,current,owner}){
 const match=requestedCard(s,request,current)
 const [target,select]=useState(match),[form,change]=useState(()=>match?workSuggestion(s,match,request):{})
 const writers=s.catalog.writers
 const name=id=>writers.find(w=>w.id===id)?.name||'Shared / unassigned'
 const {writer,due,priority}=form
 const edit=(c)=>{select(c);change(workSuggestion(s,c,request))}
 return <>
  {request&&<p>{request}</p>}
  <p>{owner?'Open Project Work to manage assignments. Managers can update existing deadlines and owners in their Workshop.':request&&!match?'Choose the assignment first. Check the writer, date and priority before confirming.':'Open work for feedback or review. Assignment changes affect the content owner only.'}</p>
  {s.cards.length===0&&<p>No assignments yet. Review the execution plan to start.</p>}
  {[...s.cards].sort((a,b)=>Number(b===match)-Number(a===match)).map(c=><div key={c.kind+c.id} className="sp-inset">
   <strong>{c.title}</strong><p>{name(c.writer)} · {c.due||'No deadline'} · {c.priority||'normal'} · {c.dependency||c.changes||c.visualWait||(c.approved?'Approved':c.ready?'In review':'In progress')}</p>
   {openWork&&<button type="button" className={button} onClick={()=>openWork(c)}>Open work</button>}
   {!owner&&!c.approved&&(target!==c?<button type="button" className={button} onClick={()=>edit(c)}>Reassign or schedule</button>:
    <div><label>Content owner<select value={writer} onChange={e=>change({...form,writer:e.target.value})}><option value="">Select a writer</option>
    {writers.map(w=><option key={w.id} value={w.id}>{w.name}{w.id===s.actor?' (me)':''}</option>)}</select></label>
    <label>Deadline<input type="date" value={due} onChange={e=>change({...form,due:e.target.value})}/></label>
    <label>Priority<select value={priority} onChange={e=>change({...form,priority:e.target.value})}>{['normal','high','urgent'].map(p=><option key={p}>{p}</option>)}</select></label>
    <button className={primary} type="button" disabled={!writers.some(w=>w.id===writer)||writer===c.writer&&due===(c.due||'')&&priority===(c.priority||'normal')} onClick={()=>submit('reassign',{item:c,writer,due:due||null,priority},s.name+' · '+c.title+'\n'+name(c.writer)+' → '+name(writer)+'\n'+(c.due||'No deadline')+' → '+(due||'No deadline')+'\n'+(c.priority||'normal')+' → '+priority+'\nConfirm assignment changes?')}>Confirm assignment changes</button></div>)}
  </div>)}
 </>
}

export default function ManagerFlow({id,kind,sourceId,refresh,openWork,command,expanded=false,release,owner=false,rail,onSnapshot}){
 const [s,set]=useState(),[d,draft]=useState(),[plan,update]=useState(),[refs,reference]=useState([])
 const [panel,tab]=useState(''),[request,ask]=useState(''),[message,say]=useState(''),[error,fail]=useState('')
 const [dirty,mark]=useState(false),[busy,spin]=useState(false),[changed,notify]=useState(false)
 const lock=useRef(false),attempt=useRef(null),alive=useRef(false),root=useRef(null),latest=useRef()
 const applied=useRef(null),watch=useRef(false)
 watch.current=!!(dirty||panel&&panel!=='progress')
 function reset(data){
   if(data?.project!==id||!data.catalog)throw Error('Project unavailable. Reopen the project.')
   set(data);draft(proposedPlan(data))
   const value=starterPlan(data)
   update(value);reference(data.draft.execution?.references||proposedReferences(value))
   latest.current=data;mark(false);notify(false)
 }
 useEffect(()=>{if(s?.project===id)onSnapshot?.(s)},[s,id,onSnapshot])
 async function read(){
   if(!owner)return rpc('sphere_manager_flow',id,'read')
   const state=await rpc('sphere_production',id,'read')
   const pages=state.cards.filter(c=>c.kind==='page')
   let releaseHolds=[],holdsUnknown=false
   if(pages.length){
     try{
       const result=await rpc('sphere_delivery',id,'read')
       releaseHolds=result.pages.filter(c=>c.release?.outcome==='unresolved').map(c=>c.id)
     }catch{holdsUnknown=true}
   }
   return {...state,releaseHolds,holdsUnknown,catalog:{writers:state.writers,reviewers:[],services:state.services,plans:[],pages,type:'internal'}}
 }
 useEffect(()=>{
   let live=true
   alive.current=true
   read().then(data=>{if(live){reset(data);if(expanded)tab(pipeline(data).next)}}).catch(e=>{if(live)fail(e.message)})
   const check=async()=>{
     const prev=latest.current
     if(!prev||lock.current||document.hidden)return
     try{
       const state=await read()
       if(live&&!lock.current&&prev===latest.current&&(state.revision!==prev.revision||state.stamp!==prev.stamp||state.holdsUnknown!==prev.holdsUnknown||String(state.releaseHolds)!==String(prev.releaseHolds))){
         if(watch.current)notify(true)
         else {reset(state);say('Project progress updated.')}
       }
     }catch{if(live)notify(true)}
   }
   const timer=window.setInterval(check,60000)
   const changedDelivery=e=>{if(e.detail===id)check()}
   window.addEventListener('sphere-delivery-updated',changedDelivery)
   window.addEventListener('focus',check)
   return ()=>{live=false;alive.current=false;window.clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('sphere-delivery-updated',changedDelivery)}
 },[id])
 useEffect(()=>{
   if(!dirty)return
   function warn(e){e.preventDefault();e.returnValue=''}
   window.addEventListener('beforeunload',warn)
   return ()=>window.removeEventListener('beforeunload',warn)
 },[dirty])
 function open(next){
   fail('');say('')
   if(rail&&['interpret','progress'].includes(next)){tab('');return}
   const p=!owner&&next==='review'&&!s.decisions[1]&&!s.draft.execution&&!s.catalog.plans.length&&!s.services.length?'edit':next
   tab(p)
 }
 useEffect(()=>{
   if(!s||!command||command===applied.current||busy)return
   applied.current=command
   if(dirty&& !window.confirm('Discard your unsaved edits and open this request?'))return
   if(dirty)reset(s)
   const input=command.request||''
   ask(input)
   if(command.goal){
     const current=proposedPlan(s)
     draft({...current,answers:{...current.answers,goal:command.goal},status:{...current.status,goal:'Proposed'}});mark(true)
   }
   open(command.panel)
   root.current?.scrollIntoView?.({block:'nearest'})
 },[command,s,busy])
 async function submit(action,fields={},confirm){
   if(lock.current||confirm&&!window.confirm(confirm))return
   lock.current=true;spin(true);fail('');say('')
   try{
     let outcome
     if(action==='reassign'){
       const c=fields.item
       const {error}=await supabase.rpc('set_team_work_plan',{p_project:id,p_kind:c.kind,p_source:c.id,p_assignee:fields.writer,p_due:fields.due,p_priority:fields.priority,p_revision:c.revision})
       if(error)throw Error(error.message)
     }else if(action!=='refresh'){
       const input={revision:s.revision,stamp:s.stamp,...fields}
       const key=JSON.stringify([id,action,input])
       if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
       const name=['policy','share','start','add'].includes(action)?'sphere_manager_flow':'sphere_production'
       outcome=await rpc(name,id,action,{...input,request:attempt.current.id})
     }
     const data=await read()
     if(!alive.current)return
     reset(data);attempt.current=null
     const unlocked=data.cards.filter(c=>!c.dependency&&s?.cards.some(old=>old.id===c.id&&old.dependency))
     const status=action==='add'?'New work recorded within the approved scope.':action==='start'?'M1 approved. '+(outcome.items?.length??data.catalog.plans[0]?.items.length)+' assignments created.':action==='share'?'Proposal saved for both managers. No assignments created.':action==='draft'?'Discovery saved.':action==='refresh'?'Latest project loaded.':'Change recorded. No publication requested.'
     say(status+' Version '+data.revision+'.'+(unlocked.length?' Unblocked: '+unlocked.map(c=>c.title).join(', '):''))
     tab(rail&&!['share','draft'].includes(action)?'':action==='share'?'review':action==='draft'?(pipeline(data).saved?'review':'goal'):action==='reassign'?'work':'progress')
     if(action!=='refresh')refresh?.()
   }catch(e){if(alive.current)fail(e.message||'Check the latest project before retrying.')}
   finally{lock.current=false;if(alive.current)spin(false)}
 }
 if(!s)return <div>{error?<><p role="alert">{error}</p><button type="button" className={button} onClick={()=>submit('refresh')}>Retry setup</button></>:<small>Checking project progress…</small>}</div>
 const {active,saved,blocked,stages,next,label,proposal,web}=pipeline(s)
 const source=s.catalog,existing=!!source.plans.length
 const edit=patch=>{mark(true);draft(prev=>({...prev,...patch}))}
 function change(value){
   mark(true);update(value)
   if(value.items.length!==plan.items.length)reference(proposedReferences(value))
 }
 const issue=owner?'':readyPlan(plan,source,active?proposedReferences(plan):refs)|| (active&&plan.items.some(i=>!s.active.tracks.includes(i.service))?'Use approved services only. Return to project setup to expand scope.':'')
 const canStart=!active&&!existing&&proposal?.version===s.revision&&proposal?.goal===s.draft.answers?.goal&&!proposal?.recovered
 const goal=s.draft.answers?.goal
 const held=blocked.filter(c=>c.dependency||c.visualWait)
 const {action,missing,holds}=managerGuidance(s,kind,sourceId)
 const changingPlan=['edit','preview'].includes(panel)
 function navigate(p){
   if(dirty&&!(changingPlan&&['edit','preview'].includes(p))){
     if(!window.confirm('Discard unsaved changes?'))return
     reset(s)
   }
   open(p)
 }
 if(rail&&!panel)return <div ref={root}>
   {changed&&<p role="alert">Progress may have changed. Refresh before continuing.</p>}
   {message&&<p role="status">{message}</p>}
   {error&&<p role="alert">{error}</p>}
   {rail(s,()=>submit('refresh'),busy)}
 </div>
 const managerOnly=['policy','decide','batch','release'].includes(panel)&&!active
 return <section className="sp-work mf" ref={root} aria-label="Project setup and progress">
  <fieldset disabled={busy} className="sp-body">
   <div className="mf-head"><strong>{s.name} · {active?'Active':'Setup'}</strong><small>v{s.revision} · {s.decisions.workflow?.mode||'enforced'}</small>
     <button type="button" className="ms-link" onClick={()=>submit('refresh',{},dirty?'Discard unsaved changes and refresh?':'')}>Refresh</button></div>
   {rail&&<button type="button" className={button} onClick={()=>navigate('')}>← Back to pipeline</button>}
   {!rail&&<>{active&&<div className="mf-live">
    <strong>Live progress · M1 approved</strong>
    {action&&<p>{action}</p>}
    {s.decisions[3]&&(s.brand==='changed'||s.decisions[3].brand!==s.brand)&&<div>
      <strong>M3 needs review · visual identity</strong>
      <p>{s.brand==='changed'?'The Figma source no longer matches the approved guide. Check the brand frames in Operations and approve the current guide. ':''}Review M3 again, then revisit the sitemap and reference designs.</p>
      {release&&<button className={button} type="button" onClick={release}>Open project operations</button>}
    </div>}
    {missing.map(c=><div key={c.id}>
     <p><strong>M5 needs review · {c.title}</strong> · {s.referenceState?.[c.id]?'Reference updated. Review M5 again.':c.copy?'Copy approved. The current version still needs design approval.':'Check the current copy and design approvals.'}</p>
     {openWork&&!c.unavailable&&c.id!==sourceId&&<button type="button" className={button} onClick={()=>openWork(c)}>Open {c.title} work</button>}
     {c.copy&&!s.referenceState?.[c.id]&&<details><summary>Reuse an existing Figma design</summary>
      <p>The owner can check both original frames against approved copy and submit the design for review. A manager then reviews it before approving M5 again.</p>
      <a className="ms-link" href={pageWorkspacePath(id,c.id,'design')} target="_blank" rel="noreferrer">Open page design · owner account</a>
     </details>}
    </div>)}
    {holds.length>0&&<details><summary>WordPress release on hold · {holds.join(', ')}</summary>
      <p>Check the original request in retained publication and rollback history. Recover its outcome before attempting another publication.</p>
      {release&&<button type="button" className={button} onClick={release}>Open release checks</button>}
    </details>}
   </div>}
   <div className="mf-goal">{goal||'Set a goal for this project'} {goal&&<small>· {s.draft.status.goal}</small>}</div>
   <div className="mf-head">
    <button className={primary} type="button" onClick={()=>navigate(next)}>{label}</button>
    <button className={button} type="button" aria-expanded={!!panel} onClick={()=>navigate(panel?'':'goal')}>{panel?'Close setup':'Project setup'}</button>
    <button className="ms-link" type="button" onClick={()=>navigate('progress')}>Progress · {blocked.length} blocked</button>
   </div>
   </>}
   {changed&&<p role="alert">Project work changed. Refresh before confirming.</p>}
   {message&&<p role="status">{message}</p>}
   {busy&&<p role="status">Checking the project…</p>}
   {panel&&<>{!rail&&<nav aria-label="Manager actions" className="mf-head">
    {Object.entries(panels).filter(([key])=>!['release','batch'].includes(key)||web).map(([key,title])=>
     <button type="button" key={key} aria-pressed={panel===key} className={button} onClick={()=>navigate(key)}>{title}</button>)}
    </nav>}
    <div className="mf-body" key={panel}>
    {owner&&(panel==='policy'||panel==='edit'||panel==='review'&&!active&&(!s.services.length||proposal))?<><p>Use the manager Workshop to change sequencing or create work from a shared proposal.</p>
    {proposal&&<PlanPreview plan={plan} source={source}/>}
    {openWork&&<button type="button" className={button} onClick={()=>openWork()}>Open Project Work</button>}</>:managerOnly?<p>Approve the execution plan first. {label}.</p>:<>
    {panel==='progress'&&<>
     <ol className="mf-list">{stages.map(item=><li key={item.label} data-step={item.status}><span>{item.label}</span><b>{item.status}</b></li>)}</ol>
     {held.map(c=><p key={c.kind+c.id}><strong>{c.title}</strong> · {c.dependency||c.visualWait}</p>)}
     {blocked.filter(c=>!held.includes(c)).map(c=><p key={c.kind+c.id}>{c.title} · {c.changes||'Delivery on hold'}</p>)}
     <details><summary>Decision history</summary>{s.history.map(h=><p key={h.revision}>v{h.revision} · {h.operation} · {new Date(h.created_at).toLocaleString()}</p>)}</details>
    </>}
    {panel==='goal'&&<>
     <h3>Project goal</h3>
     <label>What result matters?<textarea maxLength={1100} value={d.answers.goal||''} onChange={e=>edit({answers:{...d.answers,goal:e.target.value},status:{...d.status,goal:'Proposed'}})}/></label>
     <p>{discoveryGaps(d).length?'Still needed · '+discoveryGaps(d).join(' · '):'Review the team summary before approval.'}</p>
     <Discovery s={s} d={d} edit={edit} team={!owner} goalFirst/>
     <button type="button" className={primary} disabled={!dirty||changed} onClick={()=>submit('draft',{draft:d})}>Save goal & Discovery</button>
    </>}
    {['review','edit','preview'].includes(panel)&&(!saved?<p>Save Discovery to continue. <button type="button" className={button} onClick={()=>navigate('goal')}>Complete Discovery</button></p>:
     (active&&panel==='review')||(!active&&(existing||!!s.services.length))?
       <><p>{active?'Active plan. You can add work within approved services.':'Existing work stays in place. Select its services and reference pages.'}</p>
        {active&&!owner&&<button className={primary} type="button" onClick={()=>navigate('edit')}>Add assignments</button>}
        {source.plans.map(p=><details key={p.request_id}><summary>{p.items.length} assignments · {p.input.objectives}</summary><PlanPreview plan={p.input} source={source}/></details>)}
        <Plan key={s.revision} {...{s,d,edit,submit,dirty}}/>
       </>:panel==='edit'||panel==='review'&&!proposal?
       <>
        <h3>Build execution plan</h3>
        {s.personal&&!proposal&&<p>Your personal setup is loaded. Sharing the proposal makes its assignments visible to other project managers.</p>}
        <label>What should we deliver?<textarea maxLength={600} placeholder="Brand guidelines, Figma identity, website and SEO" value={request} onChange={e=>ask(e.target.value)}/></label>
        <p>Anka uses your goal, team summary and current scope to suggest editable assignments. Check all dates and briefs.</p>
        <ManagerResearch project={id} planning prompt={planPrompt(s,request)} answer={text=>change(fromAnswer(text,s,plan,plan.period_start||new Date().toISOString().slice(0,10)))}/>
        <ServicePlanner project={{id,start_date:d.start}} plan={plan} source={source} roster={s.designers.map(id=>({id,email:'Project designer',lanes:['design']}))} change={change} review={()=>open('preview')}/>
       </>:<>
        <h3>{panel==='preview'?'Check proposal':'Manager review · M1'}</h3>
        {proposal?.recovered&&<p>Reconstructed draft. Verify the suggested dates, briefs, ownership and references before saving.</p>}
        <p>{goal}</p><p className="sp-copy">{d.summary}</p><p>Decision maker · {d.approver}</p>
        <PlanPreview plan={plan} source={source}/>
        {!active&&plan.items.some(i=>i.type==='page')&&<fieldset><legend>Reference designs · choose one or two</legend>
         {plan.items.map((item,n)=>item.type==='page'&&<label className="sp-option" key={n}><input type="checkbox" checked={refs.includes(n)}
          disabled={refs.length===2&&!refs.includes(n)} onChange={()=>{reference(refs.includes(n)?refs.filter(i=>i!==n):[...refs,n]);mark(true);tab('preview')}}/>{item.title}</label>)}
        </fieldset>}
        <details><summary>Suggested milestones</summary>{schedule(s,{...d,tracks:planInput(plan).services}).map(t=><p key={t.key}>{t.due} · {t.label} · {t.who}</p>)}</details>
        <button className={button} type="button" onClick={()=>navigate('edit')}>Edit assignments</button>
        {issue&&<p role="alert">{issue}</p>}
        {active?<button type="button" className={primary} disabled={!!issue||changed} onClick={()=>submit('add',{plan:planInput(plan)},'Create '+plan.items.length+' additional assignments within the approved scope? No publication.')}>Confirm additional work</button>:panel==='preview'||!canStart||dirty?
         <button type="button" className={primary} disabled={!!issue||changed} onClick={()=>submit('share',{plan:planInput(plan),references:refs},'Save this version for all project managers? No work will start.')}>Save for manager review</button>:
         <button type="button" className={primary} disabled={!!issue||changed} onClick={()=>submit('start',{},'Approve M1 for '+s.name+' and create '+plan.items.length+' assignments? This activates the project and selected services. No publication.')}>Approve M1 & start {plan.items.length} assignments</button>}
       </>)}
    {panel==='work'&&<Assignments key={[s.revision,request,sourceId].join('/')} current={s.cards.find(c=>c.kind===kind&&c.id===sourceId)} {...{s,submit,openWork,request,owner}}/>}
    {panel==='policy'&&<Sequence key={s.revision} {...{s,submit}}/>}
    {panel==='decide'&&<Decisions key={[s.revision,command?.milestone,command?.note].join('/')} {...{s,submit}} focus={command?.milestone} note={command?.note}/>}
    {panel==='batch'&&web&&<Batches key={s.revision} {...{s,submit,openWork}} team={!owner&&!!openWork}/>}
    {panel==='release'&&<><p>Use the release checks to verify the current approved batch. A publisher must authorize public changes.</p>{release&&<button className={button} type="button" onClick={release}>Open release checks</button>}</>}
    </>}
    </div>
   </>}
   {dirty&&<small>Unsaved edits · save before switching projects</small>}
   {error&&<p role="alert">{error}</p>}
  </fieldset>
 </section>
}

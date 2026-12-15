import {useEffect,useRef,useState} from 'react'
import {initialPlan,planInput,projectDraft,setupWriter,nextPeriod} from '../data/managerSetup.js'
import ProjectIdentity from './ProjectIdentity.jsx'
import ServicePlanner,{PlanPreview} from './ServicePlanner.jsx'
import './managerSetup.css'

const rpc='marketing_manager_projects'
const primary='workspace-button ms-main'
const stages={identity:'Project and client',scope:'Plan work',review:'Review plan',complete:'Work created'}

function Readiness({data}) {
  const r=data.readiness
  return <details className="ms-panel">
    <summary>Account readiness · Projects {r.bound_projects} · Eligible contributors {r.eligible_staff.length}</summary>
    <p>{r.account?'Restricted sign-in verified':'Sign in again with the restricted contributor account'} · {r.grant?'Active manager grant':'Ask the owner to grant manager access'}</p>
    {!r.bound_projects&&<p>Create a new project or ask the owner to bind your account to an existing project.</p>}
    {!!r.needs_admin&&<p>{r.needs_admin} contributor accounts need administrator setup. Ask the administrator to provision their restricted login.</p>}
    <p>Only assigned projects appear here. Ask each contributor to sign in again and check their own queue after a role change.</p>
  </details>
}

function PreviousPlans({plans,open}) {
  if(!plans?.length)return null
  return <details className="ms-panel">
    <summary>Existing work · {plans.length} saved plans</summary>
    {plans.map(p=>{
      const period=nextPeriod(p.input)
      return <section key={p.request_id} className="ms-stack">
        <h4>{period?p.input.period_start+' to '+p.input.period_end:p.input.objectives}</h4>
        {p.items.map((item,index)=>{
          const info=p.input.items[index]
          return <div key={item.kind+item.id}>
            <button type="button" className="ms-link" onClick={()=>open(item)}>{item.title} →</button>
            {info?.type==='activity'&&<p>{[info.destination,info.conversion_event,info.campaign_id&&'Campaign '+info.campaign_id,
              info.creative_id&&'Creative '+info.creative_id,info.tracking_link,info.review_date&&'Review '+info.review_date].filter(Boolean).join(' · ')}</p>}
          </div>
        })}
        {period&&<small>{p.input.renewal==='pause'?'Pause after this period':'Next period preview · '+period.start+' to '+period.end+' · '+period.count+' items'}</small>}
      </section>
    })}
  </details>
}

export default function ManagerSetup({initial,command,onCreated,onOpenWork}){
  const [data,setData]=useState(initial)
  const [draft,setDraft]=useState(initial.setup?.draft||{})
  const [open,setOpen]=useState(false)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [stored,setStored]=useState('Saved')
  const [details,setDetails]=useState(null)
  const [reload,refresh]=useState(0)
  const [loadError,setLoadError]=useState('')
  const [notice,setNotice]=useState('')
  const save=useRef(null)
  if(!save.current)save.current=setupWriter(initial.setup,input=>command(rpc,{p_action:'save_setup',p_input:input}))
  const lock=useRef(false)
  const changed=useRef(false)
  const project=data.projects.find(p=>p.id===draft.projectId)
  const projectId=open&&project?.id
  const current=projectId===details?.id?details:null
  const editing=draft.stage==='scope'||draft.stage==='review'
  const resume=Boolean(stages[draft.stage])
  const permitted=!draft.projectId||Boolean(project)
  const staff=data.readiness.eligible_staff
  const active=project?.status==='active'

  useEffect(()=>{
    if(!projectId||!editing)return
    let live=true
    setDetails(null);setLoadError('')
    Promise.all([command('sphere_plan',{p_project:projectId,p_action:'list'}),
      command('project_work_members',{p_project:projectId})]).then(([source,roster])=>{
      if(live)setDetails({id:projectId,source,roster})
    }).catch(err=>{if(live)setLoadError(err.message)})
    return ()=>{live=false}
  },[projectId,editing,command,reload])

  useEffect(()=>{
    if(!changed.current || pending)return
    let live=true
    const timer=setTimeout(()=>{
      setStored('Saving…')
      save.current(draft).then(()=>{if(live){changed.current=false;setStored('Saved')}})
        .catch(err=>{if(live){setError(err.message);setStored('Unsaved')}})
    },500)
    return ()=>{live=false;clearTimeout(timer)}
  },[draft,pending,save])

  function edit(value) {
    if(lock.current)return
    changed.current=true
    setStored('Unsaved')
    setDraft(value)
    setNotice('')
    setError('')
  }
  async function run(fn) {
    if(lock.current)return
    lock.current=true
    setPending(true);setError('');setNotice('')
    try{await fn()}catch(err){setError(err.message)}
    finally{lock.current=false;setPending(false)}
  }
  async function checkpoint(value){
    setStored('Saving…')
    try{await save.current(value)}
    catch(err){setStored('Unsaved');throw err}
    changed.current=false;setDraft(value);setStored('Saved')
  }
  async function reloadDirectory(){
    const latest=await command(rpc,{})
    if(!changed.current){
      setDraft(latest.setup?.draft||{})
      save.current=setupWriter(latest.setup,input=>command(rpc,{p_action:'save_setup',p_input:input}))
    }
    setData(latest)
    refresh(n=>n+1)
  }
  function begin(value){
    if(resume&&draft.stage!=='complete'&&!window.confirm('Replace your saved setup? Already created projects, brands and assignments will be kept.'))return
    run(async()=>{await checkpoint(value);setOpen(true)})
  }
  function back(){
    run(async()=>{await checkpoint(draft);setOpen(false);await reloadDirectory()})
  }
  function execute(action,input) {
    run(async()=>{
      // Persist the exact operation before submitting. An interrupted attempt can
      // only be retried with its original ID and payload, even after a reload.
      const attempt=draft.attempt||{action,request:crypto.randomUUID(),input,
        ...(action==='apply'?{activate:!active}:{})}
      const value={...draft,attempt}
      await checkpoint(value)
      const {action:op,request}=attempt
      const result=op==='apply'?
        await command('sphere_plan',{p_action:'apply',p_project:project.id,p_request:request,
          p_input:{...planInput(value.plan),...(attempt.activate?{activate:true}:{})}}):
        await command(rpc,{p_action:op,p_request:request,p_input:attempt.input})
      let next
      if(op==='apply'){
        next={stage:'complete',projectId:project.id,items:result.items,receipt:result.request_id||request}
      }else if(op==='create'){
        next={stage:'scope',projectId:result.project_id,plan:initialPlan(value.project)}
      }else{
        next={stage:'identity',project:{...value.project,client_id:result.client_id,brand_id:result.brand_id},client:projectDraft().client}
      }
      await checkpoint(next)
      if(next.projectId)onCreated?.(next.projectId)
      await reloadDirectory()
      if(op==='create_client'||op==='add_brand')setNotice('Client and brand linked. No invitation was sent.')
    })
  }
  function saveStaff(email,lanes){
    run(async()=>{
      await checkpoint(draft)
      await command('project_work_members',{p_project:project.id,p_email:email,p_lanes:lanes})
      await reloadDirectory()
      onCreated?.(project.id)
      setNotice('Project roles saved. Ask the contributor to sign in again.')
    })
  }
  const visit=item=>onOpenWork?.(project.id,item)
  return <section className="ms-setup workspace-card" aria-label="Project setup">
    <fieldset className="ms-stack" disabled={pending}>
      <header className="ms-row">
        <div><small>{open?stages[draft.stage]:'Manager workspace'}</small>
          <h2>{open&&project?project.name:open?'New project':'Project setup'}</h2>
        </div>
        <div className="ms-row">
          {open?<><small role="status">{stored}</small>
            <button type="button" className="workspace-button" onClick={back}>Save and close</button></>:
            <><button type="button" className="workspace-button" onClick={()=>run(reloadDirectory)}>Refresh</button>
              <button type="button" className={primary} onClick={()=>begin(projectDraft())}>New project</button></>}
        </div>
      </header>
      {notice&&<p role="status">{notice}</p>}
      {!open?<><Readiness data={data}/>
        {resume&&permitted&&<div className="ms-row ms-note">
          <div><strong>{project?.name||draft.project?.name||'New project'}</strong><p>{stages[draft.stage]}</p></div>
          <button type="button" className="workspace-button" onClick={()=>{setError('');setOpen(true)}}>{draft.stage==='complete'?'View receipt':'Resume setup'}</button>
        </div>}
        {data.projects.map(p=><div key={p.id} className="ms-row ms-project">
          <div><h3>{p.name}</h3><p>{p.status} · {p.type} · {p.manager_bound?'Manager assigned':'Binding missing'}</p>
            <p>Writers · {p.writers} &nbsp; Designers · {p.designers} &nbsp; Marketers · {p.marketers}</p></div>
          <button type="button" className="workspace-button" disabled={!p.manager_bound||!['planning','active'].includes(p.status)} onClick={()=>{
            if(draft.projectId===p.id&&editing){setError('');setOpen(true)}
            else begin({stage:'scope',projectId:p.id,plan:initialPlan(p)})
          }}>{draft.projectId===p.id&&editing?'Resume plan':p.status==='planning'?'Plan and activate':'Plan work'}</button>
        </div>)}
      </>:!permitted?<p role="alert">Project access unavailable. Reopen Projects and check your assignment.</p>:
      draft.attempt?<div className="ms-stack ms-note">
        <h3>Confirmation needed · {draft.attempt.action.replaceAll('_',' ')}</h3>
        <p>The result has not been confirmed. Retry the original request to recover it safely. If the server rejected the details, correct them before trying again.</p>
        <div className="ms-row">
          <button type="button" className={primary} onClick={()=>execute()}>Retry same request</button>
          <button type="button" className="ms-link" onClick={()=>{
            if(window.confirm('Only edit after checking that the original request was rejected. A new submission will use a new request ID.'))edit({...draft,attempt:undefined})
          }}>Correct rejected details</button>
        </div>
      </div>:draft.stage==='identity'?
        <ProjectIdentity draft={draft} clients={data.clients} projects={data.projects} change={edit} execute={execute}
          search={(input,receive)=>run(async()=>receive((await command(rpc,{p_action:'search_clients',p_input:input})).matches))}/>:
      draft.stage==='complete'?<div className="ms-stack">
        <h3>Work created · {draft.items.length} assignments</h3>
        <small>Receipt · {draft.receipt}</small>
        {draft.items.map((item,i)=><button key={item.kind+item.id} type="button" className={i?'ms-link':primary} onClick={()=>visit(item)}>Open {item.title} →</button>)}
      </div>:loadError?<p role="alert">{loadError} <button type="button" className="ms-link" onClick={()=>refresh(n=>n+1)}>Retry loading</button></p>:
      !current?<p role="status">Loading services and contributors…</p>:<>
        <PreviousPlans plans={current.source.plans} open={visit}/>
        {draft.stage==='scope'?<ServicePlanner project={project} plan={draft.plan} source={current.source} roster={current.roster} staff={staff}
          saveStaff={saveStaff} change={plan=>edit({...draft,plan})} review={()=>edit({...draft,stage:'review'})}/>:
          <><PlanPreview source={current.source} plan={draft.plan}/>
            <div className="ms-row">
              <button type="button" className="workspace-button" onClick={()=>edit({...draft,stage:'scope'})}>Edit plan</button>
              <button type="button" className={primary} onClick={()=>execute('apply')}>{active?'Create assignments':'Activate and create assignments'}</button>
            </div></>}
      </>}
      {error&&<p role="alert">{error}</p>}
    </fieldset>
  </section>
}

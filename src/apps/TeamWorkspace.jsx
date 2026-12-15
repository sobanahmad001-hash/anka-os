import {useEffect, useRef, useState} from 'react'
import {useAuth} from '../context/AuthContext'
import {supabase} from '../lib/supabase'
import {buildQueue, projectsFor, roles, views, visibleQueue, workspaces} from '../data/teamQueue.js'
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

function usePortfolio(){
  const [result,set]=useState(null)
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    let live=true, pending=false
    const controller=new AbortController()
    async function load(){
      if(pending) return
      pending=true
      try{
        const {data,error}=await supabase.rpc('my_team_queue').abortSignal(controller.signal)
        if(error||!Array.isArray(data)) throw new Error()
        if(live) set({projects:data})
      }catch{
        if(live) set({error:true})
      }finally{pending=false}
    }
    load()
    const check=()=>{if(!document.hidden) load()}
    window.addEventListener('focus',check)
    const timer=window.setInterval(check,45000)
    return ()=>{live=false;controller.abort();window.removeEventListener('focus',check);window.clearInterval(timer)}
  },[revision])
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
    <summary>Assignment & deadline · {card.owner_name||'No writer assigned'}</summary>
    <form onSubmit={save}>
      <fieldset className="tw-plan" disabled={busy}>
        <label>Writer<select name="writer" defaultValue={card.assignee||''}>
          <option value="">Unassigned</option>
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

function Workshop({project,actor}) {
  return <>
    <p className="workspace-description">Paid generation requires a separate Workshop allowance for this project.</p>
    <ProjectDesignerWorkshop project={project} actorId={actor}/>
  </>
}

function WorkDetail({row,actor,back,refresh}) {
  const {project,card,design,status,owner,kind,sourceId,calendar}=row
  const [drawer,open]=useState(false)
  const [wide,setWide]=useState(()=>window.matchMedia('(min-width: 1050px)').matches)
  const [reload,reset]=useState(0)
  const savedFrom=useRef(null)
  const chatRef=useRef(null)
  const snapshot=JSON.stringify([card.copy_number,card.design_number,card.design_status,card.ready,card.approved,card.copy_approved,card.designer,card.changes])
  const [initial,setInitial]=useState(snapshot)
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
  const onSaved=()=>{savedFrom.current=project;refresh()}
  function reopen(){setInitial(snapshot);reset(n=>n+1)}
  const chat=<TeamCollaboration revision={snapshot} projectId={project.project_id} kind={kind} sourceId={sourceId}/>
  return <div className="tw-detail">
    <section>
      <div className="tw-line">
        <button className={button} onClick={back}>← Back to queue</button>
        {!wide&&<button className={button} aria-expanded={drawer} onClick={()=>open(true)}>Chat & activity {row.unread||''}</button>}
      </div>
      <p className="workspace-eyebrow mt-6">{project.project_name}</p>
      <h1 className="workspace-title">{card.title}</h1>
      <div className="tw-line mt-3"><span className="tw-state">{status}</span>
        {owner&&<span>Next · {owner}</span>}{row.due&&<span className={row.late?'tw-late':''}>Due {date(row.due)}</span>}
        <span>{versionLabel(card)}</span>
      </div>
      {card.changes&&<p className="tw-note workspace-action-warning">{card.changes}</p>}
      {initial!==snapshot&&<p role="status" className="tw-note workspace-action-warning">This work has changed. <button className={button} onClick={reopen}>Discard local edits & reopen</button></p>}
      {project.lanes.includes('manager')&&!design&&<WorkPlan key={'plan:'+card.revision} row={row} onSaved={refresh}/>}
      <div key={'editor:'+reload}>
        {design?<><section className="workspace-card mt-4 p-4"><p className="whitespace-pre-wrap">{card.brief}</p>
          <AssignedDesignCard projectId={project.project_id} item={card} userId={actor} onSaved={onSaved}/>
        </section>
        <details className="workspace-card mt-4 p-4"><summary>Workshop for this assignment</summary>
          <Workshop project={project} actor={actor}/>
        </details></>:<Brief project={project.project_id} kind={kind} id={sourceId} onSaved={onSaved}/>}
        {calendar&&project.lanes.includes('marketing')&&<TeamMarketingDelivery key={[card.revision,card.approved,card.copy_number,card.design_number].join('/')} onChanged={refresh} projectId={project.project_id} kind={kind} sourceId={sourceId}/>}
      </div>
    </section>
    {wide?<aside aria-label="Work conversation" className="tw-chat">{chat}</aside>:
      drawer&&<dialog ref={chatRef} aria-label="Work conversation" className="tw-chat" onClose={()=>open(false)}>
        <button className={button} onClick={()=>chatRef.current.close()}>← Return to work</button>
        {chat}
      </dialog>}
  </div>
}

function Queue({rows,select,view}) {
  if(!rows.length) return <p className="workspace-card p-6">No matching work. Try another project or filter.</p>
  return <div className="tw-rows workspace-card">{rows.map(row=>
    <button key={row.key} onClick={()=>select(row.key)} className="tw-row">
      <span><small>{row.project.project_name} {row.card.priority&&row.card.priority!=='normal'&&' · '+row.card.priority}</small>
        <strong>{row.card.title}</strong>
        <small>{versionLabel(row.card)} {row.unread>0&&<b>{row.unread} unread {row.mentions>0&&' · @'+row.mentions}</b>}</small>
        {row.card.deliveries?.map(d=><small key={d.destination}>{d.destination} · {d.state} · {new Date(d.due).toLocaleString()}</small>)}
      </span>
      <span><span className="tw-state" data-tone={row.changesDue||row.blocked?'warning':row.done?'success':''}>{row.status}</span>
        {row.owner&&<small>Next · {row.owner}</small>}</span>
      <span className={row.late?'tw-late':''}>
        {view==='Calendar'&&row.card.calendar_date&&<small>Calendar · {date(row.card.calendar_date)}</small>}
        {row.due?(row.late?'Overdue · ':'Due · ')+date(row.due):'No deadline'}
      </span>
    </button>
  )}</div>
}

function Workspace({projects,mode,actor,refresh}) {
  const [screen,show]=useState(openLabel[mode])
  const [scope,choose]=useState('')
  const [key,select]=useState('')
  const [query,search]=useState('')
  const [filter,narrow]=useState('')
  const assigned=projectsFor(projects,mode)
  const project=assigned.find(p=>p.project_id===scope)
  const scoped=project?[project]:scope?[]:assigned
  const rows=buildQueue(scoped,mode,actor)
  const row=rows.find(r=>r.key===key)
  const nav=views[mode].filter(v=>v!=='Content'||assigned.some(p=>p.lanes.includes('content')))
  const view=nav.includes(screen)?screen:nav[0]
  const manager=mode==='manager'
  const special=['Projects','Team','Workshop'].includes(view)
  const inbox=visibleQueue(rows,view,query,filter)
  const metrics=[
    ...(manager?[['review','To review']]:[]),
    ['attention','Changes, overdue or blocked'],
    ...(mode!=='design'?[['delivery','Delivery queue']]:[]),
    ['messages','Unread threads'],
  ]
  function navigate(v){show(v);select('');search('');narrow('')}
  function changeProject(id){choose(id);navigate(view)}
  function enterProject(id){choose(id);navigate(openLabel[mode])}
  function add(id){refresh();select([mode,project.project_id,'project_task',id].join('/'))}
  return <div className="tw-body">
    <nav aria-label="Workspace" className="tw-nav">
      {nav.map(v=><button key={v} aria-current={view===v?'page':undefined} onClick={()=>navigate(v)}>
        {v}{v==='Review'&&<span>{rows.filter(r=>r.review).length}</span>}</button>)}
    </nav>
    <div className="tw-main">
      {row?<WorkDetail key={key} row={row} actor={actor} back={()=>select('')} refresh={refresh}/>:<>
        <div className="tw-line">
          <h1 className="workspace-title">{titles[view]||view}</h1>
          <select className={button} aria-label="Project" value={scope} onChange={e=>changeProject(e.target.value)}>
            <option value="">All my projects</option>
            {assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
          </select>
        </div>
        {scope&&!project&&<p role="status">Project unavailable. <button className={button} onClick={()=>changeProject('')}>Show all my projects</button></p>}
        {manager&&view==='Projects'&&<MarketingManagerProjects onCreated={()=>{refresh();choose('')}}/>}
        {special&&<div className="tw-projects">{scoped.map(p=>
          <section key={p.project_id} className="workspace-card p-4">
            <h2>{p.project_name}</h2>
            {view==='Workshop'?<Workshop project={p} actor={actor}/>:
              view==='Team'?<ProjectWorkMembers project={p.project_id}/>:<>
                <p>{rows.filter(r=>r.project===p&&!r.done).length} active · {rows.filter(r=>r.project===p&&r.late).length} overdue</p>
                <button className={button} onClick={()=>enterProject(p.project_id)}>Open work</button>
              </>}
          </section>)}</div>}
        {!special&&<>
          {view===openLabel[mode]&&<div className="tw-metrics">
            {metrics.map(([id,label])=><button key={id} className="workspace-metric" aria-pressed={filter===id} onClick={()=>narrow(filter===id?'':id)}>
              <strong>{visibleQueue(rows,view,'',id).length}</strong>{label}
            </button>)}
          </div>}
          {view==='Calendar'&&(project?.lanes.includes('marketing')
            ? <AddActivity key={project.project_id} project={project.project_id} onSaved={add}/>
            : !project&&assigned.some(p=>p.lanes.includes('marketing'))&&<p className="workspace-description">Select a project to add a calendar entry.</p>)}
          <div className="tw-line tw-search">
            <input aria-label="Search work" type="search" placeholder="Find work, people or projects" value={query} onChange={e=>search(e.target.value)}/>
            <span role="status">{inbox.length} items</span>
            {view===openLabel[mode]&&<button className={button} aria-pressed={filter==='all'} onClick={()=>narrow(filter?'':'all')}>{filter?'Clear filter':'All work'}</button>}
          </div>
          <Queue rows={inbox} select={select} view={view}/>
        </>}
      </>}
    </div>
  </div>
}

export default function TeamWorkspace(){
  const {user,signOut}=useAuth()
  const [result,refresh]=usePortfolio()
  const [choice,choose]=useState('')
  const projects=result?.projects||[]
  const modes=workspaces(projects,user.app_metadata?.marketing_manager===true)
  const mode=modes.includes(choice)?choice:modes[0]
  return <main className="team-workspace">
    <header className="tw-top">
      <strong>Anka <span>/ Team</span></strong>
      {modes.length===1?<span>{roles[mode]}</span>:modes.length>1&&<select className={button} aria-label="Workspace role" value={mode} onChange={e=>choose(e.target.value)}>
        {modes.map(m=><option key={m} value={m}>{roles[m]}</option>)}
      </select>}
      <button className={button} onClick={refresh}>Refresh</button>
      <button className={button} onClick={signOut}>Sign out</button>
    </header>
    {!result?<p role="status" className="p-6">Loading work…</p>:result.error?<p role="alert" className="p-6">Unable to load your assignments. Refresh to try again.</p>:
     !mode?<p className="p-6">No active project assignments.</p>:
       <Workspace key={mode} {...{projects,mode,refresh}} actor={user.id}/>}
  </main>
}

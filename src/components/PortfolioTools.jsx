import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import AutoPrepare from './AutoPrepare.jsx'
import OutcomeReview from './OutcomeReview.jsx'
import RecurringWork from './RecurringWork.jsx'
import SiteLibrary from './SiteLibrary.jsx'
import './portfolioTools.css'

const button='workspace-button'
function Connections({project}){
  const [data,set]=useState(null)
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    let live=true
    supabase.rpc('sphere_project_health',{p_project:project.project_id}).then(({data,error})=>{
      if(live)set(error?{error:true}:data)
    },()=>{if(live)set({error:true})})
    return ()=>{live=false}
  },[project.project_id,revision])
  return <section className="workspace-card p-4">
    <div className="tw-line"><h2>Publishing destinations</h2><button className={button} onClick={()=>refresh(n=>n+1)}>Check again</button></div>
    {!data?<p role="status">Checking access…</p>:data.error?<p role="alert">Unable to confirm connections.</p>:<>
      {!data.destinations.length&&<p>There are no publishing destinations. Internal work can continue.</p>}
      {data.destinations.map(d=><p key={d.provider+d.target}><b>{d.provider} · {d.label}</b> · {d.granted?'Publisher assigned':'Owner to grant publishing rights'}</p>)}
      <small>Access reflects saved settings. Confirm the connection during release.</small>
      <h3>Unfinished media · last 30 days</h3>
      {!data.media.length&&<p>No outstanding project generations.</p>}
      {data.media.map(job=><p key={job.id}>{job.state.replaceAll('_',' ')} · {job.checks} checks · {new Date(job.since).toLocaleString()}
       {job.attention&&<b> · Review the existing generation before retrying.</b>}</p>)}
    </>}
  </section>
}
export function OwnerTools({project}){
  const [scope,show]=useState('')
  useEffect(()=>{
    let live=true
    supabase.rpc('sphere_context_status',{p_project:project.id}).then(({data,error})=>{
      if(live)show(error?'error':data)
    },()=>{if(live)show('error')})
    return ()=>{live=false}
  },[project.id])
  return <section className="space-y-3">
    <p><b>My ChatGPT connection · </b>{({
      unselected:'This project is outside your current selection. Choose it in your Anka connection settings before using project tools.',
      reconnect:'Access was selected, but the session is inactive. Reconnect Anka Sphere in ChatGPT.',
      drafts:'Draft grant and session present. Confirm with a project read before saving.',
      read:'Read grant and session present. Confirm with a project read.',
      error:'Unable to verify the active session.',
    })[scope]||'Checking…'}</p>
    <a className="workspace-button" href="/oauth/consent">Manage ChatGPT project access</a>
    <SiteHolds id={project.id}/>
    <AutoPrepare project={project}/>
  </section>
}

export function Operations({project,projects,chooseProject,refresh,results=false,initialTool}){
  const [tool,open]=useState(initialTool||'Connections')
  if(!project)return <section className="pf-tools">
    <p>Select a project to {results?'review outcomes and reporting health.':'check connections, reuse website layouts or manage automation.'}</p>
    <div className="pf-projects">{projects.map(p=><button key={p.project_id} className="workspace-card p-4" onClick={()=>chooseProject(p.project_id)}>
      <strong>{p.project_name}</strong>
      <span>{p.writers?.length||0} eligible writers · {p.cards.filter(c=>c.item_type==='inventory').length} in inventory</span>
      <span>{p.cards.filter(c=>c.item_type==='legacy'&&(!c.review||c.review.decision==='open')).length} records to reconcile</span>
    </button>)}</div>
  </section>
  if(results)return <OutcomeReview project={project} refresh={refresh}/>
  const tools={Connections,'Recurring work':RecurringWork,'Website library':SiteLibrary}
  const Panel=tools[tool]
  return <section className="pf-tools">
    <nav aria-label="Project operations">{Object.keys(tools).map(name=>
      <button className={button} aria-pressed={name===tool} key={name} onClick={()=>open(name)}>{name}</button>)}</nav>
    <Panel key={project.project_id} project={project} refresh={refresh}/>
  </section>
}
export function Disposition({row,refresh}){
  const {card,project}=row
  const [decision,choose]=useState(card.review?'open':'linked')
  const [busy,lock]=useState(false)
  const [error,fail]=useState('')
  const options=project.cards.filter(c=>!['inventory','legacy'].includes(c.item_type))
  async function save(event){
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    const target=options.find(o=>o.kind+'/'+o.id===form.get('target'))
    lock(true);fail('')
    try{
      const {error}=await supabase.rpc('sphere_reconcile',{p_project:project.project_id,p_kind:card.kind,p_source:card.id,
        p_input:{decision,reason:form.get('reason'),previous:card.review?.id,fingerprint:card.fingerprint,kind:target?.kind,id:target?.id}})
      if(error)throw error
      refresh()
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  return <form className="pf-form workspace-card p-4 mt-4" onSubmit={save}>
    <h2>Source review</h2>
    {card.review&&<p>Last decision · {card.review.decision} · {card.review.reason}</p>}
    <label>Decision<select value={decision} onChange={e=>choose(e.target.value)}>
      <option value="linked">Covered by existing work</option><option value="excluded">Outside current scope</option><option value="open">Needs review</option>
    </select></label>
    {decision==='linked'&&<label>Related assignment<select name="target" required defaultValue="">
      <option value="">Choose work in this project</option>{options.map(c=><option key={c.kind+c.id} value={c.kind+'/'+c.id}>{c.title} · {c.id.slice(0,8)}</option>)}
    </select></label>}
    <label>Reason<textarea name="reason" required minLength={4} maxLength={600}/></label>
    <small>This records your decision and keeps the original work unchanged.</small>
    <button disabled={busy} className={button}>Save review</button>{error&&<p role="alert">{error}</p>}
  </form>
}

function SiteHolds({id}){
  const [sites,set]=useState([])
  const [error,fail]=useState('')
  const [busy,lock]=useState(false)
  useEffect(()=>{
    let live=true
    supabase.rpc('sphere_site_freeze',{p_project:id}).then(({data,error})=>{
      if(live){if(error)fail(error.message);else set(data)}
    },()=>{if(live)fail('Could not check holds.')})
    return ()=>{live=false}
  },[id])
  async function change(site,event){
    event.preventDefault()
    if(site.id&&!window.confirm('Lift this site hold? Each release will still require review and authorization.'))return
    lock(true);fail('')
    try{
      const {data,error}=await supabase.rpc('sphere_site_freeze',{p_project:id,p_target:site.target,p_lift:site.id,
        p_reason:new FormData(event.currentTarget).get('reason')})
      if(error)throw error
      set(data)
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  return <>
    {error&&<p role="alert">{error}</p>}
    {sites.map(s=><form className="pf-form" key={s.target} onSubmit={e=>change(s,e)}>
      <b>{s.site} · {s.id?'Site on hold':s.shared?'Shared theme on hold':'Site release controls'}</b>
      {s.id?<p>{s.reason}</p>:<label>Reason for holding new releases<input required name="reason" minLength={4} maxLength={300}/></label>}
      <small>Changing a hold requires fresh evidence. Already dispatched changes and unrelated page holds remain in place.</small>
      <button className={button} disabled={busy}>{s.id?'Lift site hold':'Hold new site releases'}</button>
    </form>)}
  </>
}

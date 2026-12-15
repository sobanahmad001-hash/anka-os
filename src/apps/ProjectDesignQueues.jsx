import {useEffect, useState} from 'react'
import {useAuth} from '../context/AuthContext'
import {supabase} from '../lib/supabase'
import AssignedDesignCard from '../components/AssignedDesignCard'
import ProjectDesignerWorkshop from '../components/ProjectDesignerWorkshop.jsx'

function DesignQueueItem({projectId,item,userId}) {
  const [opened,setOpened] = useState(false)
  const assigned = item.assignee === userId
  return <details className="workspace-card my-2 p-4" onToggle={event => {
    if (event.currentTarget.open) setOpened(true)
  }}>
    <summary><strong>{item.title}</strong> · {item.status.replaceAll('_',' ')} · {assigned ? 'Assigned to you' : item.assignee ? 'Assigned to a teammate' : 'Unassigned'}{item.due && ' · Due '+item.due}</summary>
    <p className="whitespace-pre-wrap mt-3">{item.brief || 'No brief added yet.'}</p>
    {assigned && opened && <AssignedDesignCard projectId={projectId} item={item} userId={userId}/>}
  </details>
}

function SubmittedBriefs({projectId,revision}) {
  const [state,set]=useState(null)
  useEffect(()=>{
    const controller=new AbortController()
    supabase.rpc('project_role_work',{p_project:projectId,p_action:'design_briefs'}).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted)set({data,error})})
    return ()=>controller.abort()
  },[projectId,revision])
  if(state?.error)return <p role="alert">The submitted design briefs could not be loaded.</p>
  if(!state?.data?.length)return null
  return <section className="workspace-card p-4 my-3"><h2>Ready for design</h2>{state.data.map(b=><details key={b.kind+b.id}><summary>{b.title} · {b.task?'Linked design task':'Awaiting assignment'}</summary>
    <p className="whitespace-pre-wrap">{b.detail.instructions}</p><p className="whitespace-pre-wrap">{b.copy}</p>
    {b.detail.cta&&<p>Call to action · {b.detail.cta}</p>}</details>)}</section>
}

export default function ProjectDesignQueues({fixedProject}={}) {
  const {user, signOut} = useAuth()
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const uid = user.id
    async function load() {
      try {
        const {data,error} = await supabase.rpc('my_project_design_queues').abortSignal(controller.signal)
        if (error) throw error
        if (!controller.signal.aborted) setResult({uid, revision, projects:data})
      } catch {
        if (!controller.signal.aborted) setResult({uid, revision, error:true})
      }
    }
    load()
    return () => controller.abort()
  }, [user.id, revision])

  const current = result?.uid === user.id && result.revision === revision ? result : null
  const projects = current?.projects || []
  const project = fixedProject?projects.find(row=>row.project_id===fixedProject):projects.find(row => row.project_id === selected) || projects[0]
  return <main className="workspace-page"><div className="workspace-container">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="workspace-title">Design work</h1>
      <div className="flex gap-2"><button className="workspace-button" onClick={() => refresh(n => n + 1)}>Refresh</button>
        <button className="workspace-button" onClick={signOut}>Sign out</button></div>
    </header>
    {!current && <p role="status">Loading your projects…</p>}
    {current?.error && <p role="alert">Your design queues could not be loaded. Refresh to try again.</p>}
    {current?.projects && !project && <p>You haven’t joined a project yet.</p>}
    {project && <>
      {!fixedProject&&<label className="block my-4">Project <select className="workspace-button" value={project.project_id}
        onChange={e => setSelected(e.target.value)}>
        {projects.map(p => <option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
      </select></label>}
      <SubmittedBriefs key={project.project_id} projectId={project.project_id} revision={revision}/>
      <ProjectDesignerWorkshop key={user.id + ':' + project.project_id} project={project} actorId={user.id} />
      <section aria-label="Project design queue"><h2>{project.project_name}</h2>
        {!project.items.length && <p>No design tasks in this project yet.</p>}
        {project.items.map(item => <DesignQueueItem key={project.project_id+':'+item.kind+':'+item.id}
          projectId={project.project_id} item={item} userId={user.id}/>)}
      </section>
    </>}
  </div></main>
}

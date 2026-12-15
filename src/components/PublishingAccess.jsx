import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

async function access(project,action='list',values={}){
  const {data,error}=await supabase.rpc('sphere_publishing_access',{p_project:project,p_action:action,...values})
  if(error)throw Error(error.message)
  return data
}

export default function PublishingAccess({org,project,managers}){
  const [state,set]=useState(null)
  const [error,fail]=useState('')
  const [busy,lock]=useState(false)
  const id=project?.organization_id===org&&!project.archived_at?project.id:null
  useEffect(()=>{
    let live=true
    set(null);fail('')
    if(id)access(id).then(data=>{if(live)set(data)}).catch(e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[id,managers])
  if(!id)return null
  async function change(action,values,description){
    if(busy||!window.confirm(description+' for '+project.name+'?'))return
    lock(true);fail('')
    try{set(await access(id,action,values))}catch(e){fail(e.message)}finally{lock(false)}
  }
  return <section aria-label="Publishing access" className="border-t pt-4 space-y-3">
    <h3>Publishing access · {project.name}</h3>
    <p>Only a manager assigned to this project can receive access. Each grant covers one destination. You cannot grant yourself access.</p>
    {error&&<p role="alert">{error}</p>}
    {state&&<>
      {!state.destinations.length&&<p>Connect a Facebook Page or bind a verified WordPress site first.</p>}
      {!state.managers.length&&<p>Assign a manager to this project to enable publishing.</p>}
      {state.grants.map(g=><div key={g.id} className="flex flex-wrap items-center gap-2">
        <span>{g.email} · {g.provider} · {g.label||g.target} · {g.effective?'Active':'Inactive'}</span>
        <button type="button" className="workspace-button" disabled={busy} onClick={()=>change('revoke',{p_grant:g.id},
          'Revoke '+g.email+' on '+(g.label||g.target)+'. Already accepted schedules remain at the provider')}>Revoke publishing</button>
      </div>)}
      {state.destinations.map(d=><div key={d.provider+d.target_id} className="space-y-2">
        <strong>{d.provider} · {d.label}</strong>
        {d.provider==='wordpress'&&<p>Managers can authorize approved pages. WordPress also requires an assigned manager with administrative access and a site grant for the final live command.</p>}
        {state.managers.filter(m=>!state.grants.some(g=>g.manager===m.id&&g.target===d.target_id&&g.provider===d.provider)).map(m=>
          <div key={m.id}><button type="button" className="workspace-button" disabled={busy}
            onClick={()=>change('grant',{p_manager:m.id,p_provider:d.provider,p_target:d.target_id},
              'Grant '+m.email+' publishing access to '+d.label)}>Grant publishing to {m.email}</button></div>)}
      </div>)}
    </>}
  </section>
}

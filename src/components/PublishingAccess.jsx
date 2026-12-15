import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

async function access(project,action='list',values={}){
  const {data,error}=await supabase.rpc('sphere_publishing_access',{p_project:project,p_action:action,...values})
  if(error)throw Error(error.message)
  return data
}

export default function PublishingAccess({org,project,managers}){
  const [state,set]=useState(null)
  const [channel,edit]=useState({label:'',account:'',origin:''})
  const [error,fail]=useState('')
  const [busy,lock]=useState(false)
  const id=project?.organization_id===org&&!project.archived_at?project.id:null
  useEffect(()=>{
    let live=true
    set(null);fail('');edit({label:'',account:'',origin:''})
    if(id)access(id).then(data=>{if(live)set(data)}).catch(e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[id,managers])
  if(!id)return null
  async function change(action,values,description){
    if(busy||!window.confirm(description+' for '+project.name+'?'))return
    lock(true);fail('')
    try{
      if(action==='add'||action==='retire'){
        const {error}=await supabase.rpc('sphere_channel_setup',{p_project:id,p_action:action,p_input:values})
        if(error)throw Error(error.message)
        if(action==='add')edit({label:'',account:'',origin:''})
      }
      set(await access(id,action==='add'||action==='retire'?'list':action,action==='add'||action==='retire'?{}:values))
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  return <section aria-label="Publishing access" className="border-t pt-4 space-y-3">
    <h3>Publishing access · {project.name}</h3>
    <p>An active organization owner can publish approved pages to this project’s verified WordPress site. To delegate publishing, grant an assigned manager access to a specific destination.</p>
    {error&&<p role="alert">{error}</p>}
    {state&&<>
      <details className="border rounded-xl p-3 space-y-2">
        <summary>Register a manual publishing destination</summary>
        <p>For posts published outside Anka. Register each account separately. Use the existing Facebook, website and email connections for those channels.</p>
        {[['label','Channel name','Instagram'],['account','Account identifier','@brand'],['origin','Public post origin','https://www.instagram.com']].map(([key,name,example])=>
          <label className="block" key={key}>{name}
            <input className="block border rounded-lg p-2 w-full" type={key==='origin'?'url':'text'} value={channel[key]} placeholder={example}
              onChange={e=>edit({...channel,[key]:e.target.value})}/>
          </label>)}
        <button type="button" className="workspace-button" disabled={busy||Object.values(channel).some(v=>!v.trim())}
          onClick={()=>change('add',channel,'Register '+channel.label+' · '+channel.account+' at '+channel.origin)}>Register account</button>
      </details>
      {!state.destinations.length&&<p>Register a channel, connect Facebook or bind a verified WordPress site first.</p>}
      {!state.managers.length&&<p>Assign a project manager to delegate publishing.</p>}
      {state.grants.map(g=><div key={g.id} className="flex flex-wrap items-center gap-2">
        <span>{g.email} · {g.provider} · {g.label||g.target} · {g.effective?'Active':'Inactive'}</span>
        <button type="button" className="workspace-button" disabled={busy} onClick={()=>change('revoke',{p_grant:g.id},
          'Revoke '+g.email+' on '+(g.label||g.target)+'. Already accepted schedules remain at the provider')}>Revoke publishing</button>
      </div>)}
      {state.destinations.map(d=><div key={d.provider+d.target_id} className="space-y-2">
        <strong>{d.provider} · {d.label}</strong>
        {d.provider==='manual'&&<button type="button" className="workspace-button" disabled={busy}
          onClick={()=>change('retire',{target:d.target_id},'Retire '+d.label+' and revoke its grants')}>Retire account</button>}
        {d.provider==='wordpress'&&<p>A site grant covers authorized WordPress actions on this destination. Page approvals, staging evidence and release holds still apply.</p>}
        {state.managers.filter(m=>!state.grants.some(g=>g.manager===m.id&&g.target===d.target_id&&g.provider===d.provider)).map(m=>
          <div key={m.id}><button type="button" className="workspace-button" disabled={busy}
            onClick={()=>change('grant',{p_manager:m.id,p_provider:d.provider,p_target:d.target_id},
              'Grant '+m.email+' publishing access to '+d.label)}>Grant publishing to {m.email}</button></div>)}
      </div>)}
    </>}
  </section>
}

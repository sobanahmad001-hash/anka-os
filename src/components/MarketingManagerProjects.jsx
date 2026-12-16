import {OwnerTools} from './PortfolioTools.jsx'
import PublishingAccess from './PublishingAccess.jsx'
import ManagerSetup from './ManagerSetup.jsx'
import {createElement, useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {createAuthorityAdministrationRepository} from '../data/authorityAdministration'

const input='block w-full mt-1 rounded border p-2 bg-transparent'
const button='workspace-button disabled:opacity-50'
const empty={name:'',type:'internal',client_id:'',brand_id:'',description:'',start_date:'',due_date:''}

async function command(name, args) {
  const {data,error}=await supabase.rpc(name,args)
  if(error)throw new Error(error.message)
  return data
}

export function MarketingManagerProjects({onCreated,onOpenWork}) {
  const [data,setData]=useState(null)
  const [form,setForm]=useState(empty)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [cycle,reload]=useState(0)
  const attempts=useRef(new Map())
  const busy=useRef(false)
  useEffect(()=>{
    let live=true
    command('marketing_manager_projects',{}).then(rows=>{
      if(live)setData(rows)
    }).catch(err=>{if(live)setError(err.message)})
    return ()=>{live=false}
  },[cycle])
  function edit(field,value){
    setForm(prev=>({...prev,[field]:value,...(field==='type'?{client_id:'',brand_id:''}:field==='client_id'?{brand_id:''}:{})}))
    attempts.current.delete('create')
  }
  async function save(action,project) {
    if(busy.current)return
    busy.current=true
    setPending(true)
    setError('')
    setNotice('')
    try {
      const key=project||'create'
      if(!attempts.current.has(key))attempts.current.set(key,crypto.randomUUID())
      const args={p_action:action,p_request:attempts.current.get(key)}
      if(project)args.p_project=project
      else args.p_input=Object.fromEntries(Object.entries(form).filter(([,v])=>v!==''))
      const result=await command('marketing_manager_projects',args)
      attempts.current.delete(key)
      if(!project)setForm(empty)
      setNotice(project?'Project activated.':'Project created. You are its manager.')
      reload(n=>n+1)
      onCreated?.(result.project_id)
    }catch(err){setError(err.message)}finally{busy.current=false;setPending(false)}
  }
  const field=name=>({className:input,value:form[name],onChange:event=>edit(name,event.target.value)})
  const client=data?.clients.find(row=>row.id===form.client_id)
  if(data?.readiness) return <ManagerSetup initial={data} {...{command,onCreated,onOpenWork}}/>
  return <section aria-label="Managed projects" className="workspace-card p-4 space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Managed projects</h2>
      <button type="button" className={button} disabled={pending} onClick={()=>{setError('');reload(n=>n+1)}}>Refresh projects</button>
    </header>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {!data&&!error&&<p role="status">Loading projects…</p>}
    {data&&<>
      <details>
        <summary className="cursor-pointer font-medium">Create project</summary>
        <form onSubmit={event=>{event.preventDefault();save('create')}}>
          <fieldset disabled={pending} className="grid gap-3 mt-3 sm:grid-cols-2">
            <label>Project name<input required maxLength={240} {...field('name')}/></label>
            <label>Work type<select {...field('type')}>
              <option value="internal">Internal</option><option value="project">Client project</option><option value="retainer">Client retainer</option>
            </select></label>
            {form.type!=='internal'&&<>
              <label>Client<select required {...field('client_id')}>
                <option value="">Choose client</option>
                {data.clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select></label>
              <label>Brand<select required {...field('brand_id')}>
                <option value="">Choose active brand</option>
                {client?.brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
              </select></label>
            </>}
            <label>Start date<input type="date" {...field('start_date')}/></label>
            <label>Due date<input type="date" min={form.start_date} {...field('due_date')}/></label>
            <label className="sm:col-span-2">Brief<textarea {...field('description')}/></label>
            <button className={button} disabled={!form.name.trim()}>Create planning draft</button>
          </fieldset>
        </form>
      </details>
      {!data.projects.length&&<p>Start a project or ask the owner to assign one to you.</p>}
      <ul className="divide-y">{data.projects.map(p=><li className="flex flex-wrap items-center justify-between gap-2 py-3" key={p.id}>
        <span>{p.name} · {p.status}{p.due_date&&' · Due '+p.due_date}</span>
        {p.status==='planning'&&<button type="button" className={button} disabled={pending} onClick={()=>save('activate',p.id)}>Activate project</button>}
      </li>)}</ul>
    </>}
  </section>
}

export function MarketingManagerAccess({organizationId,project}){
  const [open,setOpen]=useState(false)
  const [tools,setTools]=useState(false)
  return <>
  <details className="workspace-card p-4" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Marketing Manager access</summary>
    {open&&organizationId&&createElement(OwnerGrants,{key:organizationId+project?.id, org:organizationId, project})}
  </details>
  {project?.id&&project.organization_id===organizationId&&!project.archived_at&&
    <details className="workspace-card p-4" onToggle={event=>setTools(event.currentTarget.open)}>
      <summary>AI preparation, spending &amp; site holds</summary>
      <p className="my-3">Check readiness, spending limits and previous attempts before requesting a draft.</p>
      {tools&&<OwnerTools key={project.id} project={project}/>}
    </details>}
</>
}

function OwnerGrants({org,project}) {
  const [email,setEmail]=useState('')
  const [grants,setGrants]=useState(null)
  const [error,setError]=useState('')
  const [pending,setPending]=useState(false)
  const [notice,setNotice]=useState('')
  useEffect(()=>{
    let live=true
    command('marketing_manager_access',{p_org:org}).then(rows=>{if(live)setGrants(rows)}).catch(err=>{if(live)setError(err.message)})
    return ()=>{live=false}
  },[org])
  async function change(address,enabled){
    const prompt=enabled?
      'Allow '+address+' to create projects and manage all their assigned projects? This switches the account to the restricted team workspace.':
      'Remove manager access for '+address+'? Existing project assignments and other contributor permissions remain.'
    if(pending||!window.confirm(prompt))return
    setPending(true)
    setError('')
    setNotice('')
    try{
      setGrants(await command('marketing_manager_access',{p_org:org,p_email:address,p_enabled:enabled}))
      setEmail('')
      setNotice(enabled?'Manager access granted. Ask the manager to sign in again.':'Manager access revoked.')
    }catch(err){setError(err.message)}finally{setPending(false)}
  }
  async function bind(manager,binding){
    if(pending||!window.confirm((binding?'Remove '+manager.email+' as manager of ':'Assign '+manager.email+' as manager of ')+project.name+'?'))return
    setPending(true)
    setError('')
    setNotice('')
    try{
      const repo=createAuthorityAdministrationRepository(supabase)
      const current=await repo.read(org,manager.id)
      const active=current.snapshot.project_manager_bindings.find(b=>b.project_id===project.id&&b.status==='active')
      if(active?.id!==binding?.id)throw new Error('The manager assignment changed. Review the latest list.')
      await repo.change({organizationId:org,userId:manager.id,action:binding?'revoke_project_manager':'add_project_manager',
        value:binding?.id||project.id,token:current.token,requestId:crypto.randomUUID()})
      setNotice(binding?'Project manager assignment removed.':'Project manager assigned.')
    }catch(err){setError(err.message)}
    finally{
      try{setGrants(await command('marketing_manager_access',{p_org:org}))}
      catch(err){setGrants(null);setError('Reopen this panel to check the latest assignments. '+err.message)}
      setPending(false)
    }
  }
  return <div className="space-y-3 my-3">
    <p>Use a dedicated contributor account. Managers can create projects and manage projects assigned to them. Grant the role first, then assign individual projects below.</p>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {!grants&&!error&&<p role="status">Loading managers…</p>}
    {grants&&<>
      <ul>{grants.map(g=>{
        const binding=g.projects.find(b=>b.project_id===project?.id)
        return <li key={g.id} className="flex flex-wrap items-center gap-3">
        {g.email} · {g.projects.length} project assignments
        {project?.id&&project.organization_id===org&&!project.archived_at&&
          <button type="button" disabled={pending} className={button} onClick={()=>bind(g,binding)}>
            {binding?'Remove from this project':'Assign to this project'}
          </button>}
        <button type="button" disabled={pending} className={button} onClick={()=>change(g.email,false)}>Revoke manager access</button>
      </li>})}</ul>
      <PublishingAccess org={org} project={project} managers={grants}/>

      <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();change(email.trim(),true)}}>
        <label>Contributor email<input type="email" required className={input} value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <button disabled={pending} className={button}>Grant manager access</button>
      </form>
    </>}
  </div>
}


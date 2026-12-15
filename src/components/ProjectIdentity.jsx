import {useState} from 'react'
import {withoutBlanks} from '../data/managerSetup.js'

function ClientPicker({draft,clients,change,execute,search}) {
  const [results,setResults]=useState(null)
  const [confirmed,confirm]=useState(false)
  const {client,project}=draft
  const current=clients.find(c=>c.id===project.client_id)
  const patch=values=>change({...draft,project:{...project,...values}})
  const bind=(id,brand='')=>{
    confirm(false)
    patch({client_id:id,brand_id:brand})
  }
  const field=name=>({value:client[name]||'',onChange:e=>{
    setResults(null);confirm(false)
    change({...draft,client:{...client,[name]:e.target.value}})
  }})
  const exact=results?.find(c=>(!client.email.trim()&&!client.domain.trim()||c.reasons.includes('domain')||c.reasons.includes('email'))&&
    c.name.trim().toLowerCase()===client.name.trim().toLowerCase() &&
    c.brands.some(b=>b.name.trim().toLowerCase()===client.brand_name.trim().toLowerCase()))
  return <div className="ms-stack ms-panel">
    <h3>Client and brand</h3>
    <div className="ms-fields">
      <label>Existing client<select value={current?.id||''} onChange={e=>bind(e.target.value)}>
        <option value="">Search or create a client</option>
        {clients.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id.slice(-6)}</option>)}
      </select></label>
      {current&&<label>Brand<select value={project.brand_id||''} onChange={e=>bind(current.id,e.target.value)}>
        <option value="">Add a brand</option>{current.brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
      </select></label>}
    </div>
    {current&&!project.brand_id&&<form className="ms-row" onSubmit={e=>{
      e.preventDefault();execute('add_brand',{client_id:current.id,name:client.brand_name.trim()})
    }}>
      <label>New brand name<input required maxLength={200} {...field('brand_name')}/></label>
      <button className="workspace-button" disabled={!client.brand_name.trim()}>Add brand to {current.name}</button>
    </form>}
    {!current&&<>
      <form className="ms-stack" onSubmit={e=>{
        e.preventDefault();search(withoutBlanks(client),matches=>{setResults(matches);confirm(false)})
      }}>
        <div className="ms-fields">
          <label>Client name<input maxLength={200} {...field('name')}/></label>
          <label>First brand name<input maxLength={200} {...field('brand_name')}/></label>
          <label>Website domain<input maxLength={253} placeholder="example.com" {...field('domain')}/></label>
          <label>Contact email<input type="email" maxLength={254} {...field('email')}/></label>
        </div>
        <button className="workspace-button" disabled={!Object.values(client).some(v=>v.trim())}>Check for matches</button>
      </form>
      {results&&<>
        {!results.length?<p>No matching records in your organization.</p>:<>
          <h4>Possible matches · {results.length}</h4>
          {results.map(c=><div className="ms-row" key={c.id}>
            <div><strong>{c.name}</strong><p>Matched by {c.reasons.join(', ')} · {c.brands.map(b=>b.name).join(', ')||'No active brands'}</p></div>
            <button type="button" className="workspace-button" onClick={()=>bind(c.id,c.brands.length===1?c.brands[0].id:'')}>Use client</button>
          </div>)}
          {exact?<p>Use the existing client and brand above.</p>:
            <label className="ms-check"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>I checked these matches. This is a separate client.</label>}
        </>}
        {!exact&&<div className="ms-row">
          <button type="button" className="workspace-button"
            disabled={!client.name.trim()||!client.brand_name.trim()||Boolean(results.length&&!confirmed)}
            onClick={()=>execute('create_client',withoutBlanks({...client,confirm_distinct:confirmed}))}>Create client and brand</button>
          <small>Both names are required. No invitations will be sent.</small>
        </div>}
      </>}
    </>}
  </div>
}

export default function ProjectIdentity({draft,clients,projects,change,execute,search}) {
  const {project}=draft
  const patch=values=>change({...draft,project:{...project,...values}})
  const field=name=>({value:project[name]||'',onChange:e=>patch({[name]:e.target.value})})
  const valid=project.type==='internal'||clients.some(c=>c.id===project.client_id&&c.brands.some(b=>b.id===project.brand_id))
  const similar=projects.filter(p=>p.name.trim().toLowerCase()===project.name.trim().toLowerCase())
  return <div className="ms-stack">
    <div className="ms-fields">
      <label>Project name<input maxLength={240} {...field('name')}/></label>
      <label>Work type<select value={project.type} onChange={e=>patch({type:e.target.value,client_id:'',brand_id:''})}>
        <option value="internal">Internal</option><option value="project">One-off client project</option><option value="retainer">Client retainer</option>
      </select></label>
    </div>
    {project.type!=='internal'&&<ClientPicker {...{draft,clients,change,execute,search}}/>}
    <form className="ms-stack" onSubmit={e=>{
      e.preventDefault()
      if(similar.length&&!window.confirm('A project already uses this name. Create a separate project?'))return
      execute('create',withoutBlanks(project))
    }}>
      <div className="ms-fields">
        <label>Start date<input type="date" required={project.type==='retainer'} {...field('start_date')}/></label>
        <label>Project deadline<input type="date" min={project.start_date} required={project.type==='project'} {...field('due_date')}/></label>
        <label className="ms-wide">Brief and objectives<textarea rows={3} required maxLength={4000} {...field('description')}/></label>
        <label>Deliverables and acceptance criteria<textarea maxLength={4000} {...field('scope')}/></label>
        <label>Exclusions<textarea maxLength={4000} {...field('exclusions')}/></label>
      </div>
      {similar.length>0&&<p className="ms-note">A project already has this name. Go back to Projects to use it.</p>}
      <button className="workspace-button ms-main" disabled={!project.name.trim()||!valid||!project.description.trim()}>Create planning draft</button>
    </form>
  </div>
}

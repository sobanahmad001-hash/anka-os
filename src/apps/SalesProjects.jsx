import {useState,useEffect} from 'react'
import {supabase} from '../lib/supabase'
import {campaignView,parseCampaigns,projectMetrics} from '../data/salesProjects.js'
import './salesProjects.css'

const fields=[
 ['service','Service sold'],['territory','Territory'],['goal','Targets and KPIs'],
 ['channels','Channel instructions'],['strategy','Acquisition strategy brief'],
 ['qualification','Qualification criteria'],['script','Call script'],
 ['objections','Objection handling'],['knowledge','Knowledge base']
]
const statuses={draft:'Draft',ready:'Shared with team',paused:'Paused',archived:'Archived'}
const errors={'23505':'That name or campaign is already in use in this business.',
 '42501':'Access changed. Check the business and team permissions.',
 '40001':'Another person updated this project. Reload before editing again.'}

function Edit({plans,business,clients,actor,owner,item,save,cancel,busy}){
 const roster=business?.members||[]
 const managers=roster.filter(m=>m.role==='manager'&&m.eligible&&m.rights.includes('manage'))
 const agents=roster.filter(m=>m.role==='rep'&&m.eligible)
 const project=item.kind==='project'
 const options=plans?.filter(p=>p.pipeline===business?.id)||[]
 const hidden=item.strategies?.filter(id=>!options.some(p=>p.id===id))||[]
 const missing=item.agents?.filter(id=>!agents.some(a=>a.id===id)).length
 function submit(event){
  event.preventDefault()
  const form=new FormData(event.currentTarget)
  const entry={kind:item.kind,name:form.get('name').trim()}
  if(!entry.name)return
  if(project)Object.assign(entry,{id:item.id,revision:item.revision,
   client:item.id?item.client:form.get('client')||null,manager:owner?form.get('manager'):actor,
   agents:form.getAll('agents'),strategies:form.getAll('strategies'),status:form.get('status'),
   campaigns:parseCampaigns(form.get('campaigns')),
   guide:Object.fromEntries(fields.map(([key])=>[key,form.get(key).trim()]))})
  save(entry)
 }
 return <form onSubmit={submit}>
  <fieldset disabled={busy}>
   <legend>{item.id?'Edit project':'Add '+item.kind}</legend>
   <label>Name<input autoFocus required maxLength={120} pattern=".*[^ ].*" name="name" defaultValue={item.name}/></label>
   {item.kind==='business'&&<p>This creates a Sales pipeline. Configure stages and manager access in Sales settings.</p>}
   {item.kind==='client'&&<p>Use the name of the business you represent. No portal account or invitation will be created.</p>}
   {project&&<>
    <p>Use Anka Sphere for marketing, Orbair for HVAC operations and Reality Base for property work. Choose by service, even when another Anka business is the client.</p>
    <label>Client<select name="client" disabled={!!item.id} defaultValue={item.client||''}>
     <option value="">Internal sales</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    {owner?<label>Project manager<select name="manager" required defaultValue={managers.some(m=>m.id===item.manager)?item.manager:''}>
     <option value="">Choose a delegated manager</option>
     {managers.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
    </select></label>:<p>You manage this project.</p>}
    {owner&&!managers.length&&<p role="alert">Delegate a manager in Business permissions first.</p>}
    <fieldset><legend>Assign agents</legend>
     {agents.map(a=><label key={a.id} className="sp-agent"><input type="checkbox" name="agents" value={a.id} defaultChecked={item.agents?.includes(a.id)}/>
      {a.label} · {a.rights.length?a.rights.join(', '):'Appointment only'}</label>)}
     {!agents.length&&<p>No available agents in Sales.</p>}
     {!!missing&&<label><input type="checkbox" required/> Remove {missing} unavailable team members on save</label>}
    </fieldset>
    <fieldset><legend>Lead strategy &amp; budget</legend>
     {options.map(plan=><label className="sp-agent" key={plan.id}><input type="checkbox" name="strategies" value={plan.id} defaultChecked={item.strategies?.includes(plan.id)}/>
      {plan.spec.title} · {plan.spec.service} · {plan.status} · USD {plan.budget}</label>)}
     {!options.length&&<p>{plans?'No strategy in this business yet. Propose one in Leads.':'Strategy records unavailable. Check Leads for approvals.'}</p>}
     {!!hidden.length&&<p role="alert">Linked strategy unavailable. Check its business or refresh before saving.</p>}
     <small>Use Leads for budget approval and launch. Only managers and the owner see these budget records.</small>
    </fieldset>
    <label>Campaign lists, one name per line<textarea name="campaigns" rows={3} defaultValue={item.campaigns?.join('\n')}/></label>
    <small>Use the exact campaign name from this business. A campaign can belong to one project.</small>
    <div className="sp-grid">{fields.map(([key,label],i)=><label key={key}>{label}
     {i<2?<input name={key} required={key==='service'} maxLength={120} defaultValue={item.guide?.[key]}/>:
      <textarea name={key} maxLength={5000} rows={3} defaultValue={item.guide?.[key]}/>}</label>)}</div>
    <p>The team can read this brief. Keep private contact details and credentials out. Strategy and spending still require owner approval.</p>
    <label>Project visibility<select name="status" defaultValue={item.status||'draft'}>
     {Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    <small>Sharing gives agents the playbook. It leaves lead ownership, permissions, sender settings and outreach unchanged. Pausing hides this project from agents. Existing follow-ups remain due.</small>
   </>}
   <div className="sp-actions"><button className="sp-primary" disabled={!!hidden.length}>{busy?'Saving…':'Save '+item.kind}</button>
    <button type="button" onClick={cancel}>Cancel</button></div>
  </fieldset>
 </form>
}

function Directory({initial,plans,org,actor,data,board,reload,open,onBusiness}){
 const [filter,choose]=useState(initial.business)
 const [item,edit]=useState(null)
 const [busy,wait]=useState(false)
 const [error,fail]=useState('')
 const [archive,showArchive]=useState(false)
 const [client,select]=useState(initial.client)
 const canEdit=data.owner||data.manager
 const businesses=canEdit?data.businesses:Array.from(new Map(data.projects.map(p=>[p.business,{id:p.business,name:p.businessName}])).values())
 const business=businesses.find(b=>b.id===filter)
 const clients=data.clients.filter(c=>c.business===filter)
 const projects=data.projects.filter(p=>(!filter||p.business===filter)&&(!client||p.client===client)&&archive===(p.status==='archived'))
 function start(value,scope=filter){fail('');choose(scope);edit(value)}
 async function save(entry){
  if(busy)return
  wait(true);fail('')
  try{
   const adding=entry.kind==='business'
   const result=adding?await supabase.from('sales_pipelines').insert({organization_id:org,name:entry.name}).select('id').single():
    await supabase.rpc('sales_project_save',{company_id:org,business_id:filter,entry})
   if(result.error||!result.data)throw result.error||Error()
   if(adding)onBusiness?.()
   reload('Saved '+entry.name+'.',{business:adding?result.data.id:filter,
    client:entry.kind==='client'?result.data:entry.client||''})
  }catch(e){fail(errors[e?.code]||'Save not confirmed. Reload and check before retrying.')}finally{wait(false)}
 }
 if(item)return <><h2>{item.kind==='business'?'Sales':business.name}</h2>
  <Edit {...{plans,business,clients,item,busy,actor,save}} owner={data.owner} cancel={()=>start(null)}/>
  {error&&<p role="alert">{error} <button onClick={()=>reload('')}>Reload directory</button></p>}</>
 return <>
  <div className="sp-actions">
   <label>Business<select value={filter} onChange={e=>{choose(e.target.value);select('')}}>
    <option value="">All businesses</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
   </select></label>
   {data.owner&&<button onClick={()=>start({kind:'business'})}>+ Add business</button>}
   {canEdit&&business&&<>
    <label>Client<select value={client} onChange={e=>select(e.target.value)}><option value="">All clients</option>
     {clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <button onClick={()=>start({kind:'client'})}>+ Add client</button>
    <button className="sp-primary" onClick={()=>start({kind:'project',client})}>+ Add project</button>
   </>}
   <button onClick={()=>reload('')}>Refresh</button>
  </div>
  {canEdit&&!business&&<p>{businesses.length?'Select a business to add clients and projects.':data.owner?'Add a business to get started.':'Ask the owner to delegate a business in Business permissions.'}</p>}
  {canEdit&&<label className="sp-agent"><input type="checkbox" checked={archive} onChange={e=>showArchive(e.target.checked)}/> Archived projects only</label>}
  {!projects.length&&<p role="status">{canEdit?'No projects in this view.':'No projects shared with you yet.'}</p>}
  <div className="sp-grid">{projects.map(p=>{
   const stats=projectMetrics(p,board,actor,canEdit)
   const team=businesses.find(b=>b.id===p.business)?.members||[]
   return <article key={p.id}>
    <small>{p.businessName} · {p.clientName||'Internal sales'} · {statuses[p.status]}</small>
    <h2>{p.name}</h2>
    {canEdit&&p.readOnly&&<p><strong>View only</strong> · {p.agentCount} assigned {p.agentCount===1?'agent':'agents'}</p>}
    {canEdit&&!p.readOnly&&<p>{data.manager?'You':team.find(m=>m.id===p.manager)?.label||'Check manager'} · {p.agents.length} assigned agents</p>}
    {canEdit&&!p.readOnly&&p.strategies?.map(id=>{
     const plan=plans?.find(x=>x.id===id&&x.pipeline===p.business)
     return <p key={id}>{plan?plan.spec.title+' · '+plan.status+' · USD '+plan.budget+' budget':'Linked strategy unavailable'}</p>
    })}
    {stats?<p>{stats.contacts} visible active contacts · {stats.held} with a held meeting in this business</p>:<p>Contact counts unavailable</p>}
    <div className="sp-actions">{p.campaigns.map(name=>open&&p.status==='ready'?
     <button key={name} onClick={()=>open(campaignView(p,name))}>{name} →</button>:<span key={name}>{name}</span>)}</div>
    <Guide project={p}/>
    {canEdit&&!p.readOnly&&<button onClick={()=>start({...p,kind:'project'},p.business)}>Edit project &amp; team</button>}
   </article>
  })}</div>
 </>
}

export default function SalesProjects({org,actor,open,onBusiness}){
 const [initial,defaults]=useState({business:'',client:''})
 const [plans,strategies]=useState(null)
 const [data,show]=useState(null),[board,counts]=useState(null)
 const [revision,refresh]=useState(0),[message,report]=useState('')
 function reload(text,selection={business:'',client:''}){defaults(selection);show(null);counts(null);strategies(null);report(text);refresh(n=>n+1)}
 useEffect(()=>{
  let live=true
  async function read(){
   try{
    const {data,error}=await supabase.rpc('sales_project_directory',{company_id:org})
    if(!live)return
    if(error||!data){show(false);return}
    if(data.owner||data.manager){
     const supply=await Promise.resolve(supabase.rpc('sales_supply',{org})).catch(()=>null)
     if(!live)return
     strategies(supply?.data?.campaigns||null)
    }
    show(data)
    if(data.projects.length){
     const result=await Promise.resolve(supabase.rpc('sales_focus_board',{org})).catch(()=>null)
     if(live&&result&&!result.error)counts(result.data)
    }
   }catch{if(live)show(false)}
  }
  read()
  return ()=>{live=false}
 },[org,actor,revision])
 return <section className="sp-directory sales-desk-card" aria-label="Sales projects">
  {message&&<p role="status">{message}</p>}
  {data===null?<p>Loading projects…</p>:data===false?<p role="alert">Could not load projects. <button onClick={()=>reload('')}>Retry</button></p>:
   <Directory {...{initial,plans,data,board,org,actor,reload,open,onBusiness}}/>}
 </section>
}

function Guide({project,inline=false}){
 return <details><summary>{inline?project.name+' · Playbook':'Project playbook'}</summary>
  {fields.map(([key,label])=>project.guide[key]&&<section key={key}><h3>{label}</h3><p>{project.guide[key]}</p></section>)}
 </details>
}

// Only mount for an exact business and campaign. Recheck the actor on every new list.
export function CampaignGuide({org,business,campaign}){
 const [project,show]=useState(null)
 useEffect(()=>{
  let live=true
  async function read(){
   try{
    const {data,error}=await supabase.rpc('sales_project_directory',{company_id:org})
    const current=data?.projects?.find(p=>p.status==='ready'&&p.business===business&&p.campaigns.includes(campaign))
    if(live)show(error?null:current)
   }catch{if(live)show(null)}
  }
  read()
  window.addEventListener('focus',read)
  return ()=>{live=false;window.removeEventListener('focus',read)}
 },[org,business,campaign])
 return project?<aside className="sp-directory"><Guide project={project} inline/></aside>:null
}

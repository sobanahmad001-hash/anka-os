import SalesAgentImport from './SalesAgentImport'
import {useAuth} from '../context/AuthContext'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

const org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
function publicLink(value){
 try{
  const link=new URL(value)
  return link.protocol==='https:'&&!link.username&&!link.password?link.href:null
 }catch{return null}
}
function CompanyResearch({details}){
 const source=publicLink(details.company_source_url)
 const website=publicLink(details.company_website)
 if(!source)return <p>{details.company_name ? 'Company entered: '+details.company_name+'. ' : ''}Company affiliation needs verification.</p>
 return <section aria-label="Company research"><h3>Company research</h3>
  <p><strong>{details.company_name}</strong>{details.industry&&' · '+details.industry}</p>
  <p>Verified{details.company_verified_at&&' on '+details.company_verified_at}. {details.company_evidence||''}</p>
  <p className="flex gap-4">{website&&<a className="underline" href={website} target="_blank" rel="noreferrer">Company website</a>}<a className="underline" href={source} target="_blank" rel="noreferrer">Verification source</a></p>
 </section>
}
const pageSize=30
export default function SalesOnlyWorkspace(){
 const {user}=useAuth()
 const [role,setRole]=useState(''),[contacts,setContacts]=useState([]),[page,setPage]=useState(0)
 const [total,setTotal]=useState(null),[followups,setFollowups]=useState(null)
 const [selected,setSelected]=useState(null),[entries,setEntries]=useState([]),[tasks,setTasks]=useState([])
 const [revision,refresh]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{let active=true
  supabase.rpc('sales_invited_role',{org}).then(({data,error})=>{if(active){setRole(data||'none');if(error)setError(error.message)}})
  return ()=>{active=false}
 },[])
 useEffect(()=>{let active=true
  supabase.from('sales_records').select('id,name,details',{count:'exact'}).eq('organization_id',org).eq('kind','contact').eq('archived',false).order('name').order('id').range(page*pageSize,(page+1)*pageSize).then(({data,error,count})=>{if(active){setTotal(error?null:count);setContacts(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[page,revision])
 useEffect(()=>{let active=true
  setEntries([]);setTasks([])
  if(selected)Promise.all([
   supabase.from('sales_activities').select('id,kind,occurred_at,summary,sales_call_recordings(media_url)').eq('record_id',selected.id).order('occurred_at',{ascending:false}),
   supabase.from('sales_tasks').select('id,title,due_at,completed_at').eq('record_id',selected.id).order('due_at')
  ]).then(([a,t])=>{if(active){setEntries(a.data||[]);setTasks(t.data||[]);if(a.error||t.error)setError((a.error||t.error).message)}})
  return ()=>{active=false}
 },[selected,revision])
 useEffect(()=>{
  if(role!=='rep')return
  let active=true
  supabase.from('sales_tasks').select('id,title,due_at,contact:sales_records!inner(id,name,details,organization_id,kind,archived)').eq('assignee_id',user.id).eq('contact.organization_id',org).eq('contact.kind','contact').eq('contact.archived',false).is('completed_at',null).order('due_at').limit(5)
   .then(({data,error})=>{if(active){setFollowups(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[role,user.id,revision])
 async function save(event,mode){
  event.preventDefault()
  const form=event.currentTarget,values=new FormData(form)
  setBusy(true);setError('')
  try{
   const result=mode==='contact'?await supabase.rpc('sales_assigned_intake',{org,assignee:user.id,entries:[Object.fromEntries(values)]}):
   await supabase.rpc('sales_log_entry',{entry_id:crypto.randomUUID(),target:selected.id,entry_kind:values.get('kind'),happened:new Date().toISOString(),body:values.get('summary'),metadata:{},next_title:values.get('next')||null,next_due:values.get('due')?new Date(values.get('due')).toISOString():null})
   if(result.error)throw result.error
   if(mode==='contact'){
    if(!result.data.added)throw Error('A matching contact already exists.')
    const {data,error}=await supabase.from('sales_records').select('id,name,details').eq('id',result.data.contact_id).single()
    if(error)throw error
    setSelected(data)
   }
   form.reset();refresh(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section className="mx-auto max-w-4xl space-y-5 p-4"><h1 className="text-2xl font-semibold">{role==='manager'?'Team contacts':role==='rep'?'My sales dashboard':'Sales workspace'}</h1>{error&&<p role="alert">{error}</p>}
 {role==='manager'&&<SalesAgentImport org={org} onChange={()=>refresh(n=>n+1)}/>}
 {role==='rep'&&<section className="rounded-xl border p-4"><h2 className="font-semibold">Next follow-ups</h2>
 {followups===null?<p>Loading follow-ups…</p>:followups.length?<ul>{followups.map(t=><li key={t.id}><button className="py-2 text-left underline" onClick={()=>setSelected(t.contact)}>{t.title} · {t.contact.name}</button> <small>{new Date(t.due_at)<new Date()?'Overdue · ':''}{new Date(t.due_at).toLocaleString()}</small></li>)}</ul>:<p>No follow-ups scheduled. Add a next task when you log a call.</p>}</section>}
 {role==='rep'&&<h2 className="text-lg font-semibold">My contacts{total!==null&&' ('+total+')'}</h2>}
 {role==='rep'&&total===0&&<p>Add your first contact below. Contacts your manager assigns to you will also appear here.</p>}
 {role==='rep'&&<details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">{total===0?'Add your first contact':'Add contact'}</summary><form onSubmit={e=>save(e,'contact')} className="grid gap-2">
 <label>Name <input name="name" required maxLength={300}/></label><label>Email <input type="email" name="email"/></label><label>Phone <input type="tel" name="phone"/></label>
 <label>Company <input name="company" maxLength={300}/></label><label>Industry <select name="industry"><option>U.S. Real Estate</option><option>HVAC</option></select></label><button disabled={busy}>Save contact</button></form></details>}
 <ul>{contacts.slice(0,pageSize).map(c=><li key={c.id}><button onClick={()=>setSelected(c)}>{c.name}</button></li>)}</ul>
 {(page>0||contacts.length>pageSize)&&<nav aria-label="Contact pages"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={contacts.length<=pageSize} onClick={()=>setPage(page+1)}>Next</button></nav>}
 {selected&&<article className="space-y-3"><h2>{selected.name}</h2><p>{[selected.details.email,selected.details.phone].filter(Boolean).join(' · ')}</p>
 <CompanyResearch details={selected.details}/>
 {role==='rep'&&<><button disabled={!selected.details.phone} onClick={()=>window.open('https://dialer.callhippo.com/dial?to='+encodeURIComponent(selected.details.phone),'_blank','popup,width=440,height=680,noopener,noreferrer')}>Open dialer</button>
 <form className="grid gap-2" onSubmit={e=>save(e,'activity')}><label>Activity <select name="kind">{['Call','Email','Meeting','Note'].map(k=><option key={k}>{k}</option>)}</select></label>
 <label>Outcome <textarea name="summary" required/></label><label>Next task <input name="next"/></label><label>Due <input type="datetime-local" name="due"/></label><button disabled={busy}>Log activity</button></form></>}
 <h3>Activity and recordings</h3>{entries.map(a=><div key={a.id}><strong>{a.kind}</strong> {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p>{a.sales_call_recordings?.media_url&&<audio controls preload="none" src={a.sales_call_recordings.media_url}/>}</div>)}
 <h3>Tasks</h3>{tasks.map(t=><p key={t.id}>{t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</article>}</section>
}

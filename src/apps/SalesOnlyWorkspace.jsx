import SalesManagerDashboard from './SalesManagerDashboard.jsx'
import SalesCallAssistant from './SalesCallAssistant.jsx'
import './salesAgentDesk.css'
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
 const [view,setView]=useState('today'),[loadedFor,setLoadedFor]=useState(null)
 const [role,setRole]=useState(''),[contacts,setContacts]=useState([]),[page,setPage]=useState(0)
 const [daily,setDaily]=useState(null),[appointments,setAppointments]=useState(null),[outcome,setOutcome]=useState('')
 const [dueCounts,setDueCounts]=useState(null)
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
  setLoadedFor(null);setEntries([]);setTasks([])
  if(selected)Promise.all([
   supabase.from('sales_activities').select('id,kind,occurred_at,summary,sales_call_recordings(media_url)').eq('record_id',selected.id).order('occurred_at',{ascending:false}),
   supabase.from('sales_tasks').select('id,title,due_at,completed_at').eq('record_id',selected.id).order('due_at')
  ]).then(([a,t])=>{if(active){setEntries(a.data||[]);setTasks(t.data||[]);if(a.error||t.error)setError((a.error||t.error).message);else setLoadedFor(selected.id)}})
  return ()=>{active=false}
 },[selected,revision])
 useEffect(()=>{
  if(!['manager','rep'].includes(role))return
  let active=true
  supabase.from('sales_tasks').select('id,title,due_at,contact:sales_records!inner(id,name,details,organization_id,kind,archived)').eq('assignee_id',user.id).eq('contact.organization_id',org).eq('contact.kind','contact').eq('contact.archived',false).is('completed_at',null).order('due_at').limit(5)
   .then(({data,error})=>{if(active){setFollowups(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[role,user.id,revision])
 useEffect(()=>{
  if(role!=='rep')return
  let active=true
  const start=new Date();start.setHours(0,0,0,0)
  const end=new Date(start);end.setDate(end.getDate()+1)
  const count=()=>supabase.from('sales_tasks').select('id,contact:sales_records!inner(organization_id,kind,archived)',{head:true,count:'exact'}).eq('assignee_id',user.id).eq('contact.organization_id',org).eq('contact.kind','contact').eq('contact.archived',false).is('completed_at',null)
  Promise.all([count().lt('due_at',start.toISOString()),count().gte('due_at',start.toISOString()).lt('due_at',end.toISOString())]).then(results=>{
   if(!active)return
   const failure=results.find(r=>r.error)
   if(failure){setDueCounts(null);setError(failure.error.message)}
   else setDueCounts(results.map(r=>r.count))
  })
  return ()=>{active=false}
 },[role,user.id,revision])
 useEffect(()=>{
  if(role!=='rep')return
  let active=true
  const today=new Date();today.setHours(0,0,0,0)
  const fields='contact:sales_records!record_id!inner(id,name,details,organization_id,owner_id,kind,archived)'
  function owned(query){return query.eq('contact.organization_id',org).eq('contact.owner_id',user.id).eq('contact.kind','contact').eq('contact.archived',false)}
  Promise.all([
   owned(supabase.from('sales_activities').select('id,kind,summary,occurred_at,sales_call_recordings(media_url),'+fields)).gte('occurred_at',today.toISOString()).order('occurred_at',{ascending:false}).limit(50),
   owned(supabase.from('sales_tasks').select('id,title,due_at,'+fields)).eq('assignee_id',user.id).eq('title','Founder appointment').is('completed_at',null).gte('due_at',new Date().toISOString()).order('due_at').limit(10)
  ]).then(([a,b])=>{if(active){setDaily(a.error?null:a.data);setAppointments(b.error?null:b.data);if(a.error||b.error)setError((a.error||b.error).message)}})
  return ()=>{active=false}
 },[role,user.id,revision])
 async function save(event,mode){
  event.preventDefault()
  const form=event.currentTarget,values=new FormData(form)
  setBusy(true);setError('')
  try{
   const result=mode==='contact'?await supabase.rpc('sales_assigned_intake',{org,assignee:user.id,entries:[Object.fromEntries(values)]}):
   await supabase.rpc('sales_log_entry',{entry_id:crypto.randomUUID(),target:selected.id,entry_kind:values.get('kind'),happened:new Date().toISOString(),body:[outcome,values.get('summary')].filter(Boolean).join(' · '),metadata:{},next_title:outcome==='Appointment booked'?'Founder appointment':values.get('next')||null,next_due:values.get('due')?new Date(values.get('due')).toISOString():null})
   if(result.error)throw result.error
   if(mode==='contact'){
    if(!result.data.added)throw Error('A matching contact already exists.')
    const {data,error}=await supabase.from('sales_records').select('id,name,details').eq('id',result.data.contact_id).single()
    if(error)throw error
    openContact(data)
   }
   form.reset();setOutcome('');refresh(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 function openContact(contact){setOutcome('');setSelected(contact);setView('record')}
 const dayStart=new Date();dayStart.setHours(0,0,0,0)
 const tomorrow=new Date(dayStart);tomorrow.setDate(tomorrow.getDate()+1)
 if(!['rep','manager'].includes(role))return <main className="sales-agent-desk"><p role="status">{error||(!role?'Opening Sales…':'Sales access is unavailable for this account.')}</p></main>
 return <section className="sales-agent-desk"><div className="sales-desk-title"><div><small>{role==='rep'?'Sales agent':'Sales manager'}</small><h1 className="text-2xl font-semibold">{role==='manager'?'Team workspace':view==='today'?'My Day':view==='activity'?'Activity':'My contacts'}</h1></div><span>{new Date().toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})}</span></div>{error&&<p role="alert">{error}</p>}
 {role==='manager'&&view!=='record'&&<SalesManagerDashboard managerId={user.id} org={org} revision={revision}/>}
 {role==='manager'&&<details className="sales-desk-card"><summary>Team assignments and batch import</summary><SalesAgentImport org={org} onChange={()=>refresh(n=>n+1)}/></details>}
 {role==='rep'&&<nav className="sales-desk-nav" aria-label="Sales workspace"><button aria-current={view==='today'?'page':undefined} onClick={()=>setView('today')}>My Day</button><button aria-current={['contacts','record'].includes(view)?'page':undefined} onClick={()=>setView('contacts')}>My contacts</button><button aria-current={view==='activity'?'page':undefined} onClick={()=>setView('activity')}>Activity</button></nav>}
 {role==='rep'&&view==='today'&&<div className="sales-desk-stats"><button onClick={()=>setView('contacts')}><span>My contacts</span><b>{total??'…'}</b></button><div><span>Overdue callbacks & tasks</span><b>{dueCounts?.[0]??'…'}</b></div><div><span>Due today</span><b>{dueCounts?.[1]??'…'}</b></div></div>}
 {(role==='manager'?view!=='record':view==='today')&&<section className="sales-desk-card"><h2 className="font-semibold">My next follow-ups</h2>
 {followups===null?<p>Loading follow-ups…</p>:followups.length?<ul>{followups.map(t=><li key={t.id}><button className="py-2 text-left underline" onClick={()=>openContact(t.contact)}>{t.title} · {t.contact.name}</button> <small>{!t.due_at?'Unscheduled · ':new Date(t.due_at)<dayStart?'Overdue · ':new Date(t.due_at)<tomorrow?'Today · ':''}{t.due_at&&new Date(t.due_at).toLocaleString()}</small></li>)}</ul>:<p>No follow-ups scheduled. Add a next task when you log a call.</p>}</section>}
 {role==='rep'&&view==='today'&&<section className="sales-desk-card"><h2>Upcoming founder appointments</h2>{appointments===null?'Loading appointments…':appointments.length?appointments.map(t=><p key={t.id}><button onClick={()=>openContact(t.contact)}>{t.contact.name} · {new Date(t.due_at).toLocaleString()}</button></p>):'No upcoming appointments recorded.'}</section>}
 {role==='rep'&&view==='activity'&&<section className="sales-desk-card"><h2>Today on my contacts</h2>{daily===null?'Loading activity…':daily.length?daily.map(a=><p key={a.id}><button onClick={()=>openContact(a.contact)}>{a.contact.name} · {a.kind}</button> · {new Date(a.occurred_at).toLocaleTimeString()}<br/>{a.summary}{a.sales_call_recordings?.media_url&&<audio controls preload="none" style={{maxWidth:'100%'}} src={a.sales_call_recordings.media_url}/>}</p>):'No activity recorded today.'}</section>}
 {view!=='record'&&view!=='activity'&&<section className="sales-desk-card"><h2>{role==='manager'?'Team contacts':view==='today'?'Call queue':'Contact directory'}</h2>
 {role==='rep'&&total===0&&<p>Add your first contact below. Contacts your manager assigns to you will also appear here.</p>}
 {['manager','rep'].includes(role)&&<details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">{total===0?'Add your first contact':'Add contact'}</summary><form onSubmit={e=>save(e,'contact')} className="grid gap-2">
 <label>Name <input name="name" required maxLength={300}/></label><label>Email <input type="email" name="email"/></label><label>Phone <input type="tel" name="phone"/></label>
 <label>Company <input name="company" maxLength={300}/></label><label>Industry <select name="industry"><option>U.S. Real Estate</option><option>HVAC</option></select></label><button disabled={busy}>Save contact</button></form></details>}
 <ul className="sales-call-queue">{contacts.slice(0,pageSize).map(c=><li key={c.id}><button onClick={()=>openContact(c)}><span><strong>{c.name}</strong><small>{[c.details?.company_name,c.details?.industry].filter(Boolean).join(' · ')}</small></span><span>{c.details?.phone||'Open contact'} →</span></button></li>)}</ul>
 {(page>0||(page+1)*pageSize<total)&&<nav aria-label="Contact pages"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={(page+1)*pageSize>=total} onClick={()=>setPage(page+1)}>Next</button></nav>}
 </section>}{selected&&view==='record'&&<article className="sales-desk-card space-y-3"><button onClick={()=>setView('contacts')}>← Contact directory</button><h2>{selected.name}</h2><p>{[selected.details.email,selected.details.phone].filter(Boolean).join(' · ')}</p>
 <CompanyResearch details={selected.details}/>
 {['manager','rep'].includes(role)&&<><button disabled={!selected.details.phone} onClick={()=>window.open('https://dialer.callhippo.com/dial?to='+encodeURIComponent(selected.details.phone),'_blank','popup,width=440,height=680,noopener,noreferrer')}>Open dialer</button>
 <p>If CallHippo already logged this call, choose Note to add the outcome and callback without counting another call.</p>
 <form className="grid gap-2" onSubmit={e=>save(e,'activity')}><label>Activity <select name="kind">{['Call','Email','Meeting','Note'].map(k=><option key={k}>{k}</option>)}</select></label>
 <label>Call outcome <select value={outcome} onChange={e=>setOutcome(e.target.value)}><option value="">Choose an outcome</option>{['No answer','Left voicemail','Not interested','Callback requested','Appointment booked'].map(o=><option key={o}>{o}</option>)}</select></label><label>Call notes <textarea name="summary" required/></label><label>Next task <input name="next" key={outcome} defaultValue={outcome==='Appointment booked'?'Founder appointment':outcome==='Callback requested'?'Call back':''} readOnly={outcome==='Appointment booked'}/></label><label>Due <input type="datetime-local" name="due" required={['Appointment booked','Callback requested'].includes(outcome)}/></label><button disabled={busy}>Log activity</button></form></>}
 <h3>Activity and recordings</h3>{entries.map(a=><div key={a.id}><strong>{a.kind}</strong> {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p>{a.sales_call_recordings?.media_url&&<audio controls preload="none" src={a.sales_call_recordings.media_url}/>}</div>)}
 <h3>Tasks</h3>{tasks.map(t=><p key={t.id}>{t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</article>}<SalesCallAssistant actorId={user.id} key={user.id+':'+role} contact={selected} contacts={contacts} activities={loadedFor===selected?.id?entries:[]} tasks={loadedFor===selected?.id?tasks:[]} ready={!selected||loadedFor===selected.id} onSelect={c=>{setSelected(c);if(!c&&view==='record')setView('contacts')}}/></section>
}

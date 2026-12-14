import {activityPayload,prepareActivity} from '../data/salesActivitySave.js'
import SalesContactDirectory,{ContactUpload} from './SalesContactDirectory.jsx'
import {AcquisitionTeam,AcquisitionDay} from './SalesAcquisition.jsx'
import {MyMailbox,ContactMailbox} from './SalesMailbox.jsx'
import SalesEmailCampaigns from './SalesEmailCampaigns.jsx'
import SalesTeam from './SalesTeam.jsx'
import SalesManagerDashboard from './SalesManagerDashboard.jsx'
import SalesCallAssistant from './SalesCallAssistant.jsx'
import './salesAgentDesk.css'
import SalesProspects, {ProspectEvidence} from './SalesProspects.jsx'
import {useAuth} from '../context/AuthContext'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

const org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const emptyActivity={kind:'Call',outcome:'',summary:'',next:'',due:''}
function suggestedTask(outcome){
 if(outcome==='Appointment booked')return 'Founder appointment'
 return ['Interested','Callback requested'].includes(outcome)?'Call back':''
}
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
const icons={
 today:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 contacts:'M16 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 4a4 4 0 0 1 0 7 M18 14q4 1 4 6',
 followups:'M8 3v4m8-4v4M3 10h18 M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M9 15l2 2 4-4',
 activity:'M2 12h5l4-9 4 18 3-9h4',
 recordings:'M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4',
 team:'M15 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M19 7v8m-4-4h8',
 assign:'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5'
}
function SalesNavigation({items,current,onChange,manager}){
 const drawer=useRef(null)
 const links=<nav aria-label="Sales workspace">
  <small>{manager?'Sales manager':'Sales agent'}</small>
  {items.map(([key,label])=><button key={key} aria-current={current===key?'page':undefined}
   onClick={()=>{drawer.current?.close();onChange(key)}}>
   <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[key]}/></svg>{label}
  </button>)}
 </nav>
 return <>
  <aside className="sales-sidebar">{links}</aside>
  <button className="sales-menu-trigger" aria-haspopup="dialog" onClick={()=>drawer.current.showModal()}>
   <svg aria-hidden="true" width="20" height="20" stroke="currentColor" strokeWidth="2"><path d="M1 4h18M1 10h18M1 16h18"/></svg> Menu
  </button>
  <dialog className="sales-drawer" ref={drawer} aria-label="Sales navigation" onClick={e=>{if(e.clientX>e.currentTarget.getBoundingClientRect().right)drawer.current.close()}}>
   <button onClick={()=>drawer.current.close()}>← Close menu</button>{links}
  </dialog>
 </>
}

function AgentRecordings({actor,org,openContact}){
 const [rows,setRows]=useState(null),[page,setPage]=useState(0),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  setRows(null);setError('')
  supabase.from('sales_activities').select('id,summary,occurred_at,sales_call_recordings!inner(media_url),contact:sales_records!record_id!inner(id,name,details,organization_id,owner_id,kind,archived)')
   .eq('contact.organization_id',org).eq('contact.owner_id',actor).eq('contact.kind','contact').eq('contact.archived',false).eq('kind','Call')
   .order('occurred_at',{ascending:false}).order('id').range(page*pageSize,(page+1)*pageSize)
   .then(({data,error})=>{if(active){setRows(data||[]);setError(error?.message||'')}})
  return ()=>{active=false}
 },[actor,org,page])
 return <section className="sales-desk-card"><h2>Recordings on my contacts</h2>
 {error?<p role="alert">{error}</p>:!rows?'Loading recordings…':rows.length?rows.slice(0,pageSize).map(a=><div className="sales-manager-event" key={a.id}>
 <button className="text-left underline" onClick={()=>openContact(a.contact)}>{a.contact.name}</button>
 <small>{new Date(a.occurred_at).toLocaleString()}</small>{a.summary}
 <audio controls preload="none" src={a.sales_call_recordings?.media_url}/>
 </div>):'No recordings linked to your contacts yet.'}
 <Pages label="Recording pages" page={page} more={rows?.length>pageSize} change={setPage}/>
 </section>
}
function Pages({label,page,more,change}){
 return (page>0||more)?<nav aria-label={label} className="sales-pager">
 <button disabled={!page} onClick={()=>change(page-1)}>Previous</button>Page {page+1}
 <button disabled={!more} onClick={()=>change(page+1)}>Next</button></nav>:null
}
export default function SalesOnlyWorkspace(){
 const {user}=useAuth()
 const pane=useRef(null)
 const pendingActivity=useRef(new Map())
 const [drafts,setDrafts]=useState({}),[notices,setNotices]=useState({})
 const [directoryOwner,setDirectoryOwner]=useState('')
 const [taskPage,setTaskPage]=useState(0)
 const [view,setView]=useState('today'),[loadedFor,setLoadedFor]=useState(null)
 const [role,setRole]=useState(''),[contacts,setContacts]=useState([]),[page,setPage]=useState(0)
 const [daily,setDaily]=useState(null),[appointments,setAppointments]=useState(null)
 const [dueCounts,setDueCounts]=useState(null)
 const [total,setTotal]=useState(null),[followups,setFollowups]=useState(null)
 const [selected,setSelected]=useState(null),[entries,setEntries]=useState([]),[tasks,setTasks]=useState([])
 const [revision,refresh]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const draftKey=user.id+':'+(selected?.id||'')
 const draft=drafts[draftKey]||emptyActivity,notice=notices[draftKey]
 function editActivity(field,value){
  setDrafts(previous=>{
   const current=previous[draftKey]||emptyActivity
   const updated={...current,[field]:value}
   if(field==='outcome'&&(value==='Appointment booked'||!current.next||current.next===suggestedTask(current.outcome))){
    updated.next=suggestedTask(value)
   }
   return {...previous,[draftKey]:updated}
  })
  setNotices(previous=>({...previous,[draftKey]:null}))
 }
 const taskList=view==='followups'
 useEffect(()=>{pane.current?.scrollTo(0,0)},[view,page,taskPage,selected?.id])
 useEffect(()=>{let active=true
  supabase.rpc('sales_invited_role',{org}).then(({data,error})=>{if(active){setRole(data||'none');if(data==='manager'&&new URLSearchParams(location.search).has('email_campaign'))setView('emailCampaigns');if(error)setError(error.message)}})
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
  supabase.from('sales_tasks').select('id,title,due_at,contact:sales_records!record_id!inner(id,name,details,organization_id,kind,archived)').eq('assignee_id',user.id).eq('contact.organization_id',org).eq('contact.kind','contact').eq('contact.archived',false).is('completed_at',null).order('due_at').order('id').range(taskList?taskPage*pageSize:0,taskList?(taskPage+1)*pageSize:4)
   .then(({data,error})=>{if(active){setFollowups(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[role,user.id,revision,taskList,taskPage])
 useEffect(()=>{
  if(role!=='rep')return
  let active=true
  const start=new Date();start.setHours(0,0,0,0)
  const end=new Date(start);end.setDate(end.getDate()+1)
  const count=()=>supabase.from('sales_tasks').select('id,contact:sales_records!record_id!inner(organization_id,kind,archived)',{head:true,count:'exact'}).eq('assignee_id',user.id).eq('contact.organization_id',org).eq('contact.kind','contact').eq('contact.archived',false).is('completed_at',null)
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
   let request
   if(mode==='activity'){
    request=prepareActivity(pendingActivity.current.get(draftKey),activityPayload(selected.id,values,draft.outcome))
    pendingActivity.current.set(draftKey,request)
   }
   const result=mode==='contact'?await supabase.rpc('sales_contact_intake',{org,entries:[Object.fromEntries(values)]}):
   await supabase.rpc('sales_log_entry',request.args)
   if(result.error)throw result.error
   if(mode==='contact'){
    if(!result.data.added)throw Error('This contact already exists or is restricted.')
    const {data,error}=await supabase.from('sales_records').select('id,name,details').eq('id',result.data.contact_id).single()
    if(error)throw error
    form.reset();openContact(data)
   }else{
    const text=request.args.next_due?'Activity and follow-up saved.':'Activity saved.'
    setNotices(previous=>({...previous,[draftKey]:{text}}))
    if(pendingActivity.current.get(draftKey)===request)pendingActivity.current.delete(draftKey)
    setDrafts(previous=>{
     if((previous[draftKey]||emptyActivity)!==draft)return previous
     const remaining={...previous}
     delete remaining[draftKey]
     return remaining
    })
   }
   refresh(n=>n+1)
  }catch(e){
   if(mode==='activity')setNotices(previous=>({...previous,[draftKey]:{error:true,text:e.message}}))
   else setError(e.message)
  }finally{setBusy(false)}
 }
 function openContact(contact){
  setSelected(contact)
  if(contact)setView('record')
  else if(view==='record')setView('contacts')
 }
 const dayStart=new Date();dayStart.setHours(0,0,0,0)
 const tomorrow=new Date(dayStart);tomorrow.setDate(tomorrow.getDate()+1)
 if(!['rep','manager'].includes(role))return <section className="sales-agent-desk"><p role="status">{error||(!role?'Opening Sales…':'Sales access is unavailable for this account.')}</p></section>
 const manager=role==='manager'
 const items=[
  ['today',manager?'Dashboard':'My Day'],['contacts',manager?'Contacts':'My contacts'],
  ['followups','Follow-ups'],['activity',manager?'Team activity':'Activity'],['recordings','Recordings'],
  ...(manager?[['team','Team'],['assign','Import & assign'],['emailCampaigns','Email campaigns']]:[])
 ]
 const current=view==='record'?'contacts':view
 const title=view==='record'?'Contact details':items.find(([key])=>key===current)?.[1]
 function navigate(key){setDirectoryOwner('');setView(key);setTaskPage(0);pane.current?.scrollTo(0,0)}
 return <section className="sales-workspace">
 <SalesNavigation manager={manager} items={items} current={current} onChange={navigate}/>
 <div className="sales-scroll" ref={pane} tabIndex={0} role="region" aria-label="Sales content">
 <div className="sales-agent-desk"><div className="sales-desk-title"><div><small>{manager?'Sales manager':'Sales agent'}</small><h1>{title}</h1></div><span>{new Date().toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})}</span></div>{error&&<p role="alert">{error}</p>}
 {manager&&['today','activity','recordings'].includes(view)&&<SalesManagerDashboard view={view} managerId={user.id} org={org} revision={revision}/>}
 {role==='rep'&&view==='today'&&<MyMailbox key={'mailbox:'+user.id} openContacts={()=>navigate('contacts')}/>}
 {manager&&view==='emailCampaigns'&&<SalesEmailCampaigns org={org}/>}
 {manager&&view==='team'&&<AcquisitionTeam org={org}/>}
 {role==='rep'&&view==='today'&&<AcquisitionDay key={user.id} org={org} actor={user.id} revision={revision} onClaim={()=>refresh(n=>n+1)}/>}
 {manager&&view==='team'&&<SalesTeam org={org} onChange={()=>refresh(n=>n+1)}/>}
 {manager&&view==='assign'&&<><section className="sales-desk-card scd"><h2>Import named contacts</h2><p>Upload people directly into Contacts, then assign them to an agent. Use the private lead pool below for businesses that still need research or approval.</p><ContactUpload org={org} manager onChange={()=>refresh(n=>n+1)}/><button onClick={()=>{setDirectoryOwner('unassigned');setView('contacts')}}>Open unassigned contacts</button></section><SalesProspects org={org} onChange={()=>refresh(n=>n+1)}/></>}
 {!manager&&view==='recordings'&&<AgentRecordings actor={user.id} org={org} openContact={openContact}/>}
 {role==='rep'&&view==='today'&&<div className="sales-desk-stats"><button onClick={()=>setView('contacts')}><span>My contacts</span><b>{total??'…'}</b></button><div><span>Overdue callbacks & tasks</span><b>{dueCounts?.[0]??'…'}</b></div><div><span>Due today</span><b>{dueCounts?.[1]??'…'}</b></div></div>}
 {(taskList||view==='today')&&<section className="sales-desk-card"><h2 className="font-semibold">My next follow-ups</h2>
 {followups===null?<p>Loading follow-ups…</p>:followups.length?<ul>{followups.slice(0,taskList?pageSize:5).map(t=><li key={t.id}><button className="py-2 text-left underline" onClick={()=>openContact(t.contact)}>{t.title} · {t.contact.name}</button> <small>{!t.due_at?'Unscheduled · ':new Date(t.due_at)<dayStart?'Overdue · ':new Date(t.due_at)<tomorrow?'Today · ':''}{t.due_at&&new Date(t.due_at).toLocaleString()}</small></li>)}</ul>:<p>No follow-ups scheduled. Add a next task when you log a call.</p>}{taskList?<Pages label="Task pages" page={taskPage} more={followups?.length>pageSize} change={setTaskPage}/>:<button className="sales-link" onClick={()=>navigate('followups')}>All follow-ups →</button>}</section>}
 {role==='rep'&&view==='today'&&<section className="sales-desk-card"><h2>Upcoming founder appointments</h2>{appointments===null?'Loading appointments…':appointments.length?appointments.map(t=><p key={t.id}><button onClick={()=>openContact(t.contact)}>{t.contact.name} · {new Date(t.due_at).toLocaleString()}</button></p>):'No upcoming appointments recorded.'}</section>}
 {role==='rep'&&view==='activity'&&<section className="sales-desk-card"><h2>Today on my contacts</h2>{daily===null?'Loading activity…':daily.length?daily.map(a=><p key={a.id}><button onClick={()=>openContact(a.contact)}>{a.contact.name} · {a.kind}</button> · {new Date(a.occurred_at).toLocaleTimeString()}<br/>{a.summary}{a.sales_call_recordings?.media_url&&<audio controls preload="none" style={{maxWidth:'100%'}} src={a.sales_call_recordings.media_url}/>}</p>):'No activity recorded today.'}</section>}
 {(view==='contacts'||view==='today')&&<section className="sales-desk-card"><h2>{role==='manager'?'Team contacts':view==='today'?'Call queue':'Contact directory'}</h2>
 {role==='rep'&&total===0&&<p>Add your first contact below. Contacts your manager assigns to you will also appear here.</p>}
 {['manager','rep'].includes(role)&&<details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">{total===0?'Add your first contact':'Add contact'}</summary><form onSubmit={e=>save(e,'contact')} className="grid gap-2">
 <label>Name <input name="name" required maxLength={300}/></label><label>Email <input type="email" name="email"/></label><label>Phone <input type="tel" name="phone"/></label>
 <label>Company <input name="company" maxLength={300}/></label><label>Industry <input name="industry" list="sales-intake-industries" maxLength={80} placeholder="Choose or type an industry"/></label><datalist id="sales-intake-industries"><option>HVAC</option><option>U.S. Real Estate</option></datalist><p>{manager?'This contact will start unassigned.':'This contact will be assigned to you.'}</p><button disabled={busy}>Save contact</button></form></details>}
 {view==='today'&&<><ul className="sales-call-queue">{contacts.slice(0,pageSize).map(c=><li key={c.id}><button onClick={()=>openContact(c)}><span><strong>{c.name}</strong><small>{[c.details?.company_name,c.details?.industry].filter(Boolean).join(' · ')}</small></span><span>{c.details?.phone||'Open contact'} →</span></button></li>)}</ul>
 <Pages label="Contact pages" page={page} more={(page+1)*pageSize<total} change={setPage}/><button className="sales-link" onClick={()=>navigate('contacts')}>Open organized contact directory →</button></>}
 </section>}{view==='contacts'&&<SalesContactDirectory org={org} initialOwner={directoryOwner} manager={manager} revision={revision} onChange={()=>refresh(n=>n+1)} onOpen={openContact}/>}{selected&&view==='record'&&<article className="sales-desk-card space-y-3"><button onClick={()=>setView('contacts')}>← Contact directory</button><h2>{selected.name}</h2><p>{[selected.details.email,selected.details.phone].filter(Boolean).join(' · ')}</p>
 {selected.details.prospect_sources?<ProspectEvidence person={selected.details} evidence={selected.details.prospect_sources}/>:<CompanyResearch details={selected.details}/>}
 {['manager','rep'].includes(role)&&<><button disabled={!selected.details.phone} onClick={()=>window.open('https://dialer.callhippo.com/dial?to='+encodeURIComponent(selected.details.phone),'_blank','popup,width=440,height=680,noopener,noreferrer')}>Open dialer</button>
 <p>If CallHippo already logged this call, choose Note to add the outcome and callback without counting another call.</p>
 <form key={draftKey} className="grid gap-2" onSubmit={e=>save(e,'activity')}>
  <label>Activity <select name="kind" value={draft.kind} onChange={e=>editActivity('kind',e.target.value)}>{['Call','Email','Meeting','Note'].map(k=><option key={k}>{k}</option>)}</select></label>
  <label>Call outcome <select value={draft.outcome} onChange={e=>editActivity('outcome',e.target.value)}><option value="">Choose an outcome</option>{['No answer','Left voicemail','Interested','Not interested','Callback requested','Appointment booked'].map(o=><option key={o}>{o}</option>)}</select></label>
  <label>Activity notes <textarea name="summary" value={draft.summary} onChange={e=>editActivity('summary',e.target.value)}/></label>
  <label>Next task <input name="next" value={draft.next} onChange={e=>editActivity('next',e.target.value)} required={['Interested','Callback requested'].includes(draft.outcome)} readOnly={draft.outcome==='Appointment booked'}/></label>
  <label>Due <input type="datetime-local" name="due" value={draft.due} onChange={e=>editActivity('due',e.target.value)} required={['Appointment booked','Callback requested','Interested'].includes(draft.outcome)}/></label>
  <button disabled={busy}>{busy?'Saving…':'Save activity and follow-up'}</button>
  {notice&&<p role={notice.error?'alert':'status'}>{notice.text}</p>}
 </form></>}
 <h3>Activity and recordings</h3>{entries.map(a=><div key={a.id}><strong>{a.kind}</strong> {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p>{a.sales_call_recordings?.media_url&&<audio controls preload="none" src={a.sales_call_recordings.media_url}/>}</div>)}
 {role==='rep'&&<ContactMailbox key={user.id+selected.id} actor={user.id} contact={selected} onActivity={()=>refresh(n=>n+1)}/>}
 <h3>Tasks</h3>{tasks.map(t=><p key={t.id}>{t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</article>}</div></div><SalesCallAssistant onNoteSaved={()=>refresh(n=>n+1)} actorId={user.id} key={user.id+':'+role} contact={selected} contacts={contacts} activities={loadedFor===selected?.id?entries:[]} tasks={loadedFor===selected?.id?tasks:[]} ready={!selected||loadedFor===selected.id} onSelect={openContact}/></section>
}

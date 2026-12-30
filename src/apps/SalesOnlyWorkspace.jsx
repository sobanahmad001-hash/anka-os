import SalesTeamMeetings from './SalesTeamMeetings.jsx'
import {Contribution} from './SalesSupply.jsx'
import {SalesProfile} from './SalesMailbox.jsx'
import SalesManagerOps from './SalesManagerOps.jsx'
import {useSalesInstall} from './salesInstall.jsx'
import {MoveContacts,InactiveContacts} from './SalesInactive.jsx'
import {TeamReviews} from './SalesCallReview.jsx'
import {navigation,leadRows} from '../data/salesDesk.js'
import PipelineDesk from './SalesPipelineDesk.jsx'
import Inbound from './Inbound.jsx'
import SalesConversationDesk from './SalesConversationDesk.jsx'
import SalesCommunications from './SalesCommunications.jsx'
import {SalesAudio} from './SalesVoice.jsx'
import SalesPhone,{PhoneHealth} from './SalesEmbeddedDialer.jsx'
import Deal,{DealList} from './SalesDelivery.jsx'
import WorkBoard from './SalesWorkBoard.jsx'
import SalesProjects from './SalesProjects.jsx'
import SalesContactDirectory,{ContactUpload} from './SalesContactDirectory.jsx'
import {AcquisitionTeam,AcquisitionDay} from './SalesAcquisition.jsx'
import SalesTeam from './SalesTeam.jsx'
import SalesManagerDashboard from './SalesManagerDashboard.jsx'
import SalesCallAssistant from './SalesCallAssistant.jsx'
import './salesAgentDesk.css'
import SalesProspects, {ProspectEvidence} from './SalesProspects.jsx'
import {useAuth} from '../context/AuthContext'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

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
 projects:'M3 6h7l2 2h9v12H3Z M7 12h10 M7 16h6',
 profile:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2Z',
 pipeline:'M3 4h18v16H3Z M9 4v16 M15 4v16 M5 8h2 M11 11h2 M17 14h2',
 leads:'M4 4H20L14 12V19L10 21V12Z',
 communications:'M3 4h18v13H9l-6 4z M4 5l8 6 8-6',
 calendar:"M4 5H20V21H4ZM4 10H20M8 3V7M16 3V7",
 deals:'M3 6h18v15H3z M8 6V3h8v3 M3 12h18',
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
 const install=useSalesInstall(drawer)
 const links=<nav aria-label="Sales workspace">
  <small>{manager?'Manager Workshop':'Agent Workshop'}</small>
  {items.map(([key,label])=><button key={key} aria-current={current===key?'page':undefined}
   onClick={()=>{drawer.current?.close();onChange(key)}}>
   <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[key]}/></svg>{key==='contacts'?'Companies & People':label}
  </button>)}
  {install.button}
 </nav>
 return <>
  <aside className="sales-sidebar"><div className="sf-brand"><svg viewBox="0 0 36 34" width="30" height="30" aria-hidden="true"><path fill="#235aea" d="M0 32 16 1h4l16 31-12-3-6-13-8 14Z"/><path fill="#75a4ff" d="m10 30 8-14 4 8Z"/></svg><span>Anka Sales</span></div>{links}<PhoneHealth/></aside>
  <button className="sales-menu-trigger" aria-haspopup="dialog" onClick={()=>drawer.current.showModal()}>
   <svg aria-hidden="true" width="20" height="20" stroke="currentColor" strokeWidth="2"><path d="M1 4h18M1 10h18M1 16h18"/></svg> Menu
  </button>
  {install.instructions}
  <dialog className="sales-drawer" ref={drawer} aria-label="Sales navigation" onClick={e=>{if(e.clientX>e.currentTarget.getBoundingClientRect().right)drawer.current.close()}}>
   <button onClick={()=>drawer.current.close()}>← Close menu</button>{links}
  </dialog>
 </>
}

export default function SalesOnlyWorkspace(){
 const {user}=useAuth()
 const [orgs,setOrgs]=useState(null),[choice,choose]=useState(''),[failure,fail]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('sales_work_orgs').then(({data,error})=>{if(active){setOrgs(data||[]);fail(error?.message||'')}});return ()=>{active=false}},[user.id])
 if(!orgs?.length)return <p role="status">{failure||(orgs?'Sales access unavailable':'Opening Sales…')}</p>
 const org=orgs.includes(choice)?choice:orgs[0]
 return <>{orgs.length>1&&<select aria-label="Sales organization" value={org} onChange={e=>choose(e.target.value)}>{orgs.map(o=><option key={o}>{o}</option>)}</select>}<SalesDesk key={user.id+org} org={org}/></>
}
function PastDeals({org,revision,select}){
 const [legacyOpen,setOpen]=useState(false)
 return <details className="sales-desk-card" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>All legacy deals and delivery</summary>
  {legacyOpen&&<DealList org={org} revision={revision} select={select}/>}
 </details>
}
export function SalesDesk({org,staffRole}){
 const {user}=useAuth()
 const [state,update]=useState({list:'today'}),[importing,setImporting]=useState(false)
 const pane=useRef(null), drafts=useRef(new Map())
 const [directoryOwner,setDirectoryOwner]=useState('')
 const [deal,selectDeal]=useState(null)
 const [view,setView]=useState(()=>new URLSearchParams(globalThis.location?.search).has('email_campaign')?'communications':'today'),[loadedFor,setLoadedFor]=useState(null)
 const [role,setRole]=useState(''),[contacts,setContacts]=useState([])
 const [revision,refresh]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [businesses,scope]=useState([])
 const [campaignBusinesses,setCampaignBusinesses]=useState([])
 useEffect(()=>{
  if(!['contacts','assign'].includes(view)||!['manager','rep'].includes(role))return
  let live=true
  supabase.rpc('sales_campaign_businesses',{org}).then(({data,error})=>{
   if(live)setCampaignBusinesses(error?[]:data||[])
  }).catch(()=>{if(live)setCampaignBusinesses([])})
  return ()=>{live=false}
 },[org,role,view,revision])
 const [leads,setLeads]=useState(null)
 const [reportView,report]=useState('manager')
 useEffect(()=>{
  let live=true
  if(!['rep','manager'].includes(role))return
  supabase.rpc('sales_pipeline_desk',{org}).then(({data,error})=>{
   if(live)scope(error?null:data||[])
  }).catch(()=>{if(live)scope(null)})
  function check(){if(!document.hidden)refresh(n=>n+1)}
  window.addEventListener('focus',check)
  return ()=>{live=false;window.removeEventListener('focus',check)}
 },[org,role,revision])
 useEffect(()=>{
  if(view!=='leads'||role!=='rep')return
  let live=true
  setLeads(null)
  supabase.rpc('sales_work_board',{org}).then(({data,error})=>{
   if(live)setLeads(error?false:leadRows(data.rows,user.id))
  }).catch(()=>{if(live)setLeads(false)})
  return ()=>{live=false}
 },[org,view,role,user.id,revision])
 const [total,setTotal]=useState(null)
 const [selected,setSelected]=useState(null),[entries,setEntries]=useState([]),[tasks,setTasks]=useState([])
 useEffect(()=>{pane.current?.scrollTo(0,0)},[view,selected?.id])
 useEffect(()=>{let active=true
  if(staffRole){setRole(staffRole);return}
  supabase.rpc('sales_invited_role',{org}).then(({data,error})=>{if(active){setRole(data||'none');if(data==='manager'&&new URLSearchParams(globalThis.location?.search).has('email_campaign'))setView('communications');if(error)setError(error.message)}})
  return ()=>{active=false}
 },[staffRole,org])
 useEffect(()=>{let active=true
  supabase.from('sales_records').select('id,name,details',{count:'exact'}).eq('organization_id',org).eq('kind','contact').eq('archived',false).order('name').order('id').range(0,pageSize-1).then(({data,error,count})=>{if(active){setTotal(error?null:count);setContacts(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[org,revision])
 useEffect(()=>{let active=true
  setLoadedFor(null);setEntries([]);setTasks([])
  if(selected)Promise.all([
   supabase.from('sales_activities').select('id,kind,occurred_at,summary,sales_call_recordings(media_url)').eq('record_id',selected.id).order('occurred_at',{ascending:false}),
   supabase.from('sales_tasks').select('id,title,due_at,completed_at').eq('record_id',selected.id).order('due_at')
  ]).then(([a,t])=>{if(active){setEntries(a.data||[]);setTasks(t.data||[]);if(a.error||t.error)setError((a.error||t.error).message);else setLoadedFor(selected.id)}})
  return ()=>{active=false}
 },[selected,revision])
 async function save(event){
  event.preventDefault()
  const form=event.currentTarget,values=new FormData(form)
  setBusy(true);setError('')
  try{
   const result=await supabase.rpc('sales_contact_intake',{org,entries:[Object.fromEntries(values)]})
   if(result.error)throw result.error
   if(!result.data.added)throw Error(result.data.reasons?.[0]?.reason||'This contact already exists or is restricted.')
   const {data,error}=await supabase.from('sales_records').select('id,name,details').eq('id',result.data.contact_id).single()
   if(error)throw error
   form.reset();openContact(data);refresh(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 function openContact(contact){
  setSelected(contact)
  if(contact){
   if(view!=='today'&&view!=='record')update({list:view==='leads'?'new':'all'})
   setImporting(false);setView('record')
  }
  else if(view==='record')setView('contacts')
 }
 if(!['rep','manager'].includes(role))return <section className="sales-agent-desk"><p role="status">{error||(!role?'Opening Sales…':'Sales access is unavailable for this account.')}</p></section>
 const manager=role==='manager'
 const items=navigation(manager,businesses||[])
 items.splice(2,0,['pipeline','Pipeline'])
 items.push(['projects',manager?'Projects & Clients':'My Projects'])
 const current=view==='record'?'today':view==='emailCampaigns'?'team':view
 const title=view==='record'?'Contact workspace':items.find(([key])=>key===current)?.[1]||'Deals'
 function navigate(key){setImporting(false);if(key==='today')update({list:'today'});setDirectoryOwner('');setView(key);pane.current?.scrollTo(0,0)}
 function managerPage(page){
  if(['activity','reviews'].includes(page)){report(page==='reviews'?'reviews':'manager');navigate('activity')}
  else navigate(page)
 }
 const workspace={brief:manager&&view==='today'&&<SalesManagerOps org={org} revision={revision} compact go={managerPage}/>,state,update,importing,setImporting,back:()=>setView('today'),extras:selected&&view==='record'&&loadedFor===selected.id&&<> <ContactHistory key={'history:'+selected.id} org={org} target={selected.id} revision={revision} manager={manager}/>
 <details className="sales-desk-card"><summary>Contact details, sources and activity</summary>
 <h2>{selected.name}</h2><p>{[selected.details.email,selected.details.phone].filter(Boolean).join(' · ')}</p>
 {selected.details.prospect_sources?<ProspectEvidence person={selected.details} evidence={selected.details.prospect_sources}/>:<CompanyResearch details={selected.details}/>}
  <h3>Activity{manager?' and recordings':''}</h3>{entries.map(a=><div key={a.id}><strong>{a.kind}</strong> {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p>{manager&&a.sales_call_recordings?.media_url&&<SalesAudio key={a.sales_call_recordings.media_url} src={a.sales_call_recordings.media_url}/>}</div>)}
 <h3>Completed tasks</h3>{tasks.filter(t=>t.completed_at).map(t=><p key={t.id}>{t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</details></>}
 return <SalesPhone org={org} manager={manager} onOpen={openContact} onChange={()=>refresh(n=>n+1)} key={user.id+org+role}><section className="sales-workspace sf-shell">
 <SalesNavigation manager={manager} items={items} current={current} onChange={navigate}/>
 <div className="sales-scroll" ref={pane} tabIndex={0} role="region" aria-label="Sales content">
 <div className="sales-agent-desk">{view!=='record'&&view!=='today'&&view!=='communications'&&<div className="sales-desk-title"><div><small>{manager?'Manager Workshop':'Agent Workshop'}</small><h1>{title}</h1></div><span>{new Date().toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})}</span></div>}{error&&<p role="alert">{error}</p>}
 <SalesTeamMeetings key={org+user.id+(view==='calendar'?'calendar':'day')} org={org} actor={user.id} view={view} openCalendar={()=>navigate('calendar')}/>
 {businesses===null&&<p role="alert">Business access unavailable. <button onClick={()=>refresh(n=>n+1)}>Retry</button></p>}
 {view==='projects'&&<SalesProjects key={org+user.id+role} org={org} actor={user.id} onBusiness={()=>refresh(n=>n+1)} open={filter=>{
   if(filter){navigate('today');update(filter)}
 }}/>}
 {view==='leads'&&role==='rep'&&<>
  {org==='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'&&<Contribution org={org}/>}
  <section className="sales-desk-card sw"><h2>Assigned leads</h2><p>First contact only. Return to My Day for promises and replies.</p>
   {leads?.length>0&&<MoveContacts rows={leads} org={org} onChange={()=>refresh(n=>n+1)}/>}
   <InactiveContacts {...{org,manager,revision}} onChange={()=>refresh(n=>n+1)}/>
   {leads===null?'Loading leads…':leads===false?<button onClick={()=>refresh(n=>n+1)}>Reload leads</button>:leads.length?leads.map(r=><button className="sw-line" key={r.id} onClick={()=>openContact(r)}>{r.name} · {r.details.company_name||r.details.industry||'Review contact'}</button>):'No new leads assigned.'}</section>
  {!staffRole&&<AcquisitionDay key={user.id} org={org} actor={user.id} revision={revision} onClaim={()=>refresh(n=>n+1)}/>}
 </>}
 {view==='profile'&&<SalesProfile org={org} actor={user.id}/>}
 {view==='communications'&&<SalesConversationDesk key={org+user.id+role} org={org} actor={user.id} revision={revision} manager={manager} onOpen={openContact}/>}
 {manager&&view==='activity'&&<>
 <div className="sales-report-tabs"><button aria-pressed={reportView==='manager'} onClick={()=>report('manager')}>Manager</button> <button aria-pressed={reportView==='activity'} onClick={()=>report('activity')}>Activity</button> <button aria-pressed={reportView==='reviews'} onClick={()=>report('reviews')}>Call reviews</button> <button aria-pressed={reportView==='recordings'} onClick={()=>report('recordings')}>Recordings</button></div>
 {reportView==='manager'?<SalesManagerOps org={org} revision={revision} go={managerPage} open={openContact}/>:reportView==='reviews'?<TeamReviews org={org} revision={revision}/>:<>
 <Inbound org={org} revision={revision} mode="reports"/>
 <SalesManagerDashboard view={reportView} managerId={user.id} org={org} revision={revision}/></>}</>}

 {(view==='deals'||manager&&view==='activity'&&!['manager','reviews'].includes(reportView))&&<PipelineDesk key={org+view} org={org} actor={user.id} manager={manager} businesses={businesses} onOpen={openContact} onChange={()=>refresh(n=>n+1)} reports={view==='activity'}/>}
 {manager&&view==='team'&&<><Inbound org={org} revision={revision} mode="settings"/><AcquisitionTeam org={org}/></>}
 {manager&&view==='team'&&<SalesTeam org={org} onChange={()=>refresh(n=>n+1)}/>}
 {manager&&view==='assign'&&<><details className="sales-desk-card"><summary>Manage active and inactive contacts</summary><SalesContactDirectory {...{org,manager,revision}} businesses={campaignBusinesses} onChange={()=>refresh(n=>n+1)} onOpen={openContact}/></details><SalesProspects org={org} open={openContact} navigate={navigate} onChange={()=>refresh(n=>n+1)}/><details className="sales-desk-card"><summary>Import named contacts</summary><section className="sales-desk-card scd"><p>Direct imports go to Contacts. Use the private pool for leads awaiting review.</p><ContactUpload businesses={campaignBusinesses} org={org} manager onChange={()=>refresh(n=>n+1)}/><button onClick={()=>{setDirectoryOwner('unassigned');setView('contacts')}}>Open unassigned contacts</button></section></details></>}
 {manager&&view==='deals'&&<><PastDeals org={org} revision={revision} select={selectDeal}/>{deal&&<Deal key={deal} id={deal} revision={revision} actor={user.id} onChange={()=>refresh(n=>n+1)}/>}</>}

 {(view==='today'||view==='calendar'||view==='pipeline')&&<WorkBoard lifecycleOnly={view==='pipeline'} workspace={view==='today'?workspace:null} calendarOnly={view==='calendar'} onCalendar={show=>navigate(show?'calendar':'today')} onLeads={()=>navigate('assign')} key={view} org={org} actor={user.id} manager={manager} revision={revision} onDeal={id=>{selectDeal(id);navigate('deals')}} onChange={()=>refresh(n=>n+1)} onOpen={openContact}/>}
 {(view==='contacts')&&<section className="sales-desk-card"><h2>{role==='manager'?'Team contacts':'Contact directory'}</h2>
 {role==='rep'&&total===0&&<p>Add your first contact below. Contacts your manager assigns to you will also appear here.</p>}
 {['manager','rep'].includes(role)&&<details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">{total===0?'Add your first contact':'Add contact'}</summary><form onSubmit={e=>save(e,'contact')} className="grid gap-2">
 <label>Name <input name="name" required maxLength={300}/></label><label>Email <input type="email" name="email"/></label><label>Phone <input type="tel" name="phone"/></label>
 <label>Source <input name="source"/></label><label>Source URL <input name="source_url" type="url"/></label><label>Website <input name="website" type="url"/></label><label>Research opener <textarea name="brief"/></label><label>Company <input name="company" maxLength={300}/></label><label>Industry <input name="industry" list="sales-intake-industries" maxLength={80} placeholder="Choose or type an industry"/></label><datalist id="sales-intake-industries"><option>HVAC</option><option>U.S. Real Estate</option></datalist><p>{manager?'This contact will start unassigned.':'This contact will be assigned to you.'}</p><button disabled={busy}>Save contact</button></form></details>}
 </section>}{view==='contacts'&&<SalesContactDirectory businesses={campaignBusinesses} org={org} initialOwner={directoryOwner} manager={manager} revision={revision} onChange={()=>refresh(n=>n+1)} onOpen={openContact}/>}{selected&&view==='record'&&<article className="cb-record"> <WorkBoard workspace={workspace} drafts={drafts.current} key={selected.id} org={org} actor={user.id} manager={manager} revision={revision} contact={selected} onOpen={openContact} onChange={()=>refresh(n=>n+1)}/>
</article>}</div></div><SalesCallAssistant onNoteSaved={()=>refresh(n=>n+1)} actorId={user.id} key={user.id+':'+role} contact={view==='record'?selected:null} contacts={contacts} activities={loadedFor===selected?.id?entries:[]} tasks={loadedFor===selected?.id?tasks:[]} ready={!selected||loadedFor===selected.id} onSelect={openContact}/></section></SalesPhone>
}

function ContactHistory(props){
 const [open,toggle]=useState(false)
 return <details className="sales-desk-card" onToggle={e=>toggle(e.currentTarget.open)}>
  <summary>Communications · Calls, transcripts and emails</summary>
  {open&&<SalesCommunications {...props}/>}
 </details>
}

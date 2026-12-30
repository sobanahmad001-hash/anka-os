import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {forecast,rate,territories,withDeadline} from '../data/salesManagerOps.js'
import './salesManagerOps.css'

const when=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Karachi',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
const money=n=>n.toLocaleString(undefined,{maximumFractionDigits:2})
function Target({agent,org,reload}){
 const [busy,lock]=useState(false),[error,warn]=useState('')
 async function save(e){
  e.preventDefault()
  const form=e.currentTarget,raw=form.elements.calls.value
  lock(true);warn('')
  try{
   const {error}=await supabase.rpc('sales_manager_goal',{company:org,member:agent.id,calls:raw?Number(raw):null,expected:agent.revision})
   if(error)throw error
   form.closest('details').open=false
   reload()
  }catch(e){warn(e.code==='40001'?'Changed elsewhere. Refresh before editing.':'Could not confirm the target. Refresh and check.')}
  finally{lock(false)}
 }
 return <details><summary>Daily target · {agent.goal??'Set'}</summary>
  <form onSubmit={save}><label>Calls per day for {agent.label}
   <input type="number" min="1" max="1000" name="calls" defaultValue={agent.goal??''}/></label>
   <small>Leave blank to remove. This does not change lead limits.</small>
   <button disabled={busy}>Save target</button>{error&&<p role="alert">{error}</p>}</form>
 </details>
}

export default function SalesManagerOps({org,revision,go,open,compact=false}){
 const [days,period]=useState(1),[version,bump]=useState(0),[state,set]=useState(null)
 const [notice,warn]=useState(''),[limit,more]=useState(8),[filter,pick]=useState('')
 const reload=()=>bump(v=>v+1)
 useEffect(()=>{
  let live=true,pending=false
  async function load(){
   if(pending||document.hidden)return
   pending=true
   try{
    const {data,error}=await withDeadline(signal=>{
     const req=supabase.rpc('sales_manager_ops',{company:org,days})
     return req.abortSignal?req.abortSignal(signal):req
    },15000)
    if(error||!data?.team)throw Error()
    if(live)set({org,days,data})
   }catch{if(live)set({org,days,failed:true})}
   finally{pending=false}
  }
  load()
  const timer=setInterval(load,60000)
  document.addEventListener('visibilitychange',load)
  window.addEventListener('online',load)
  return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);window.removeEventListener('online',load)}
 },[org,days,revision,version])
 const current=state?.org===org&&state.days===days?state:null
 if(!current)return <p role="status">Checking team activity…</p>
 if(current.failed)return <p role="alert">Team report unavailable. <button onClick={reload}>Try again</button></p>
 const d=current.data,team=d.team,total=k=>team.reduce((n,a)=>n+a[k],0)
 const due=d.queue.filter(q=>q.kind==='Promise'),check=due.filter(q=>q.newer).length
 const callbacks=d.queue.length-due.length,answered=total('answers'),dialed=total('dials')
 const behind=team.filter(a=>a.eligible&&a.goal&&a.goal>a.today).length
 const brief=<div className="mo-brief"><div><strong>{d.role==='admin'?'Owner':'Manager'} brief · Today</strong>
  <p>{total('today')} dials · {due.length-check} due promises · {check} to reconcile · {callbacks} callback items · {d.calendar.pending} meeting requests</p>
  <small>{behind} below target so far · {team.filter(a=>a.listening).length} phones listening · Updated {when(d.asOf)} PKT</small></div>
  {compact?<button onClick={()=>go('activity')}>Open manager report →</button>:<button onClick={reload}>Refresh</button>}</div>
 if(compact)return <div className="mo">{brief}</div>
 const overlaps=territories(team),groups=forecast(d.businesses,Date.parse(d.asOf))
 const queue=d.queue.filter(q=>!filter||q.kind===filter)
 async function inspect(q){
  if(!q.contact)return go('communications')
  warn('')
  try{
   const {data,error}=await supabase.from('sales_records').select('id,name,details,owner_id').eq('organization_id',org).eq('kind','contact').eq('archived',false).eq('id',q.contact).single()
   if(error||!data)throw Error()
   open(data)
  }catch{warn('Contact unavailable. Refresh and check ownership.')}
 }
 return <section className="mo" aria-label="Manager report">
  {brief}
  <div className="mo-head"><h2>Calling & conversion</h2><select aria-label="Call period" value={days} onChange={e=>period(Number(e.target.value))}>
   <option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select></div>
  <div className="mo-stats">{[['Dials',dialed,total('quick')+' via Quick Dial'],['Answered',answered,rate(answered,dialed)+' answer rate'],['Accepted meetings',total('accepted'),'Credited to booker'],['Inbound',d.inbound.total,d.inbound.connected+' connected · '+d.inbound.missed+' missed']].map(([label,n,detail])=>
   <div key={label}><span>{label}</span><b>{n}</b><small>{detail}</small></div>)}</div>
  <small>Since {when(d.since)} PKT by call start · {total('failed')} failures before dialing excluded · {total('legacy')} linked CallHippo calls included. Manual logs stay in Activity. An answer may be voicemail.</small>
  <div className="mo-pair"><article><div className="mo-head"><h3>Promises & callbacks · {d.queue.length}</h3>
   <select aria-label="Follow-up type" value={filter} onChange={e=>{pick(e.target.value);more(8)}}><option value="">All open items</option><option value="Promise">Due promises</option><option value="Callback">Callbacks</option></select></div>
   <small>Check newer activity before escalating. Opening an item leaves the task open.</small>
   {queue.slice(0,limit).map(q=><button className="mo-row" key={q.kind+q.id} onClick={()=>inspect(q)}>
    <strong>{q.name||'Review in Inbox'} · {q.kind}</strong><span>{q.newer?'Check newer activity':q.kind==='Promise'?'Due':'Missed'} · {when(q.due)} PKT · {team.find(a=>a.id===q.agent)?.label||'Check owner'}</span></button>)}
   {!queue.length&&<p>Nothing pending in this view.</p>}
   {queue.length>limit&&<button onClick={()=>more(limit+10)}>Show more</button>}
   {notice&&<p role="alert">{notice}</p>}
   <button onClick={()=>go('communications')}>Inbox & voicemail</button>
  </article><article><h3>Account & approvals</h3>
   <p>Google Meet · {d.booking}</p>
   <small>{d.calendar.pending} requests · {d.calendar.review} outcomes to check · {d.calendar.upcoming} upcoming</small>
   <button onClick={()=>go('calendar')}>Review calendar</button>
   <p>My mailbox · {d.mailbox?'Connected':'Needs setup'}<br/>Phone access · {d.voice?'Allowed':'Check permissions'}{d.people&&<><br/>People · {d.people}</>}</p>
   <p>Business access · {d.businesses.map(b=>b.name).join(', ')||'None delegated'}</p>
   <small>{d.role==='admin'?'Grant access by business in Team & settings.':'An owner grants pipeline access. Check your personal mailbox in Inbox.'}</small>
   <button onClick={()=>go('team')}>Team & settings</button>
  </article></div>
  <div className="mo-head"><h2>Team & coaching</h2><button onClick={()=>go('reviews')}>Call reviews</button></div>
  <small>Call and meeting counts follow the selected period. Targets, assignments and phone status are current. Coaching uses completed call reviews.</small>
  <div className="mo-grid">{team.map((a,i)=><article key={a.id}>
   <strong>{a.label}</strong><small>{a.tier||'Past contributor'} · {a.listening?'Listening for calls':a.phone==='Ready'?'Check inbound connection':a.phone}</small>
   <p>{a.dials} dials · {a.answers} answered ({rate(a.answers,a.dials)})<br/>{a.accepted} accepted meetings · {a.reviews} reviews</p>
   <small>{a.failed? a.failed+' pre-dial failures · Check phone before coaching':a.answers&&!a.accepted?'Review outcomes and meeting asks':a.dials&&!a.answers?'Check reachability and local calling hours':'Check next commitments'}</small>
   {a.tier==='rep'&&<>
    <p>{a.workload} contacts · {a.promises} open promises</p>
    <small>{[a.sector,a.city,a.region].filter(Boolean).join(' · ')||'No territory'} · {a.enabled?'Allowance '+a.allowance:'Paused'}{overlaps[i]?' · Shared territory, check split':''}</small>
    {a.eligible?<><p>Today · {a.today}{a.goal?' / '+a.goal+' calls':' calls'}</p>
     <Target key={a.revision} agent={a} org={org} reload={reload}/></>:<small>Check availability before assignment</small>}</>}
  </article>)}</div>
  <div className="mo-pair"><article><h3>Lead distribution</h3>
   <p>{d.review} awaiting review · {d.ready} ready · {d.unassigned} unassigned contacts</p>
   <small>Check workload and territory above. Review each suggested allocation before confirming.</small>
   <button onClick={()=>go('assign')}>Review leads</button>
  </article><article><h3>Qualified pipeline</h3>
   {!groups.length&&<p>{d.businesses.length?'No open or won qualified deals.':'Ask the owner to delegate a business to view its forecast.'}</p>}
   {groups.map((g,i)=><div key={i}><strong>{g.name} · {g.currency}</strong>
    <p>{money(g.open)} open · {money(g.won)} won<br/>{money(g.next)} expected to close in 30 days</p>
    <small>{g.undated} without close dates · {g.risk} missing or overdue next steps · {g.unpriced} excluded from totals</small></div>)}
   <small>Current deal value by currency. Forecast uses dated open deals without probability weighting. Won value is separate from cash collected.</small>
   <button onClick={()=>go('deals')}>Review deals</button>
  </article></div>
 </section>
}

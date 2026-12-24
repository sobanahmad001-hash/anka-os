import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {coverage,fresh} from '../data/peopleCoverage'
import {hrUrl} from './MyHR'

const labels={hrm:'HRM',diversify:'Diversify'}
const time=v=>v?new Date(v).toLocaleString():'No update'
const button='workspace-button text-sm'
export default function AnkaPeople({org,openTeam}){
 const [summary,report]=useState(null)
 const [data,setData]=useState(),[busy,setBusy]=useState(false),[error,fail]=useState('')
 const [rev,refresh]=useState(0),[token,show]=useState(),[view,choose]=useState('Team'),[query,search]=useState('')
 useEffect(()=>{
  const abort=new AbortController()
  async function load(){
   try{
    const r=await supabase.rpc('anka_people',{p_org:org}).abortSignal(abort.signal)
    if(r.error||!r.data)throw Error()
    if(!abort.signal.aborted){setData(r.data);fail('')}
    try{
     const stats=await supabase.rpc('people_access_summary').abortSignal(abort.signal)
     if(!abort.signal.aborted)report(stats.error?null:stats.data)
    }catch{if(!abort.signal.aborted)report(null)}
   }catch{if(!abort.signal.aborted){setData(null);fail('People unavailable. Check your owner access or retry.')}}
  }
  load()
  const timer=setInterval(load,60000)
  return ()=>{clearInterval(timer);abort.abort()}
 },[org,rev])
 async function change(src,k,subject,link,title,op){
  if(!window.confirm((op==='issue'?'Generate a private 10-minute code for ':'Remove this link and stop updates for ')+title+' in '+labels[src]+'? Access rights stay unchanged.'))return
  setBusy(true);show(null);fail('')
  try{
   const r=await supabase.rpc('anka_people',{p_org:org,op,src,k,subject,expected:link?.started||null})
   if(r.error)throw Error()
   if(r.data.code)show({title,src,k,code:r.data.code})
   refresh(n=>n+1)
  }catch{fail('Could not update this link. Refresh and check the connector and current account.')}
  finally{setBusy(false)}
 }
 function controls(src,k,subject,title,link,closed=false){
  const run=op=>change(src,k,subject,link,title,op)
  return <div className="flex flex-wrap items-center gap-2 text-sm" key={src}>
   <strong>{labels[src]}</strong>
   {link?.remote?<><span>{link.remote} · {fresh(link.observed,data.at)?link.state?.status:'Verify status'}</span><small>{time(link.observed)}</small></>:
   <>{link&&<span>{Date.parse(link.expires)>Date.parse(data.at)?'Awaiting confirmation':'Expired'}</span>}
   {!closed&&<button className={button} disabled={busy||!fresh(data.connectors[src],data.at)} onClick={()=>run('issue')}>{link?'Replace code':'Link '+k}</button>}</>}
   {link&&<button disabled={busy} className="underline" onClick={()=>run('unlink')}>{link.remote?'Unlink':'Cancel link'}</button>}
  </div>
 }
 const rows=data?coverage(data):[]
 const matches=value=>value.toLowerCase().includes(query.toLowerCase().trim())
 const filtered=rows.filter(p=>matches([p.person,p.uid,p.sphereRole,p.salesRole,p.hr?.remote,p.dv?.remote].join(' '))&&
  (view==='Team'||view==='Review'&&p.concerns.length||view==='Exits'&&p.exit))
 const work=data?.work.filter(w=>matches([w.name,w.label,w.id].join(' ')))||[]
 return <section className="space-y-4">
  <div className="flex flex-wrap justify-between gap-3"><h2 className="text-2xl font-semibold">Anka People</h2>
   <button className={button} disabled={busy} onClick={()=>refresh(n=>n+1)}>Refresh</button></div>
  {error&&<p role="alert">{error}</p>}
  {data===undefined&&<p role="status">Checking account links…</p>}
  {data&&<>
   <nav className="flex flex-wrap gap-4 underline">
    <button onClick={openTeam}>Manage OS access</button><a href="/sphere/portfolio">Project Work</a><a href="/sphere/sales">Sales</a>
    <a href={hrUrl} target="_blank" rel="noreferrer">HRM ↗</a><a href="https://anka-diversify-os-production.up.railway.app/" target="_blank" rel="noreferrer">Diversify ↗</a>
   </nav>
   <div className="grid gap-3 md:grid-cols-3">
    <div className="workspace-card p-4"><strong>{rows.length} OS accounts · {rows.filter(p=>p.concerns.length).length} to review</strong>
     <p className="text-sm">{time(data.at)} · Local time</p></div>
    {Object.entries(labels).map(([key,name])=><div className="workspace-card p-4" key={key}><strong>{name} · {fresh(data.connectors[key],data.at)?'Connected':key in data.connectors?'Check connection':'Setup needed'}</strong>
     <p className="text-sm">{time(data.connectors[key])}</p></div>)}
   </div>
   <section className="workspace-card p-4 space-y-2">
    <h3 className="font-semibold">Sales onboarding</h3>
    {summary?<><p>{summary.agents} agents · {summary.paired} paired · {summary.fresh} synced · {summary.accepted} HRM handoffs accepted</p>
    <p>{summary.unconfirmed} awaiting sign-in · {summary.setup} setup requests pending · {summary.paused} paused</p>
    {summary.enabled?<a className="underline" href={hrUrl+'/admin/employees/add'} target="_blank" rel="noreferrer">Add a Sales agent in HRM ↗</a>:<p>New Sales enrollment is off.</p>}</>:<p>Access summary unavailable.</p>}
    <p className="text-sm">For existing agents, verify the HRM record before pairing. For transfers or promotions, review business permissions in Sales. Review open contacts and meetings before closing an exit.</p>
   </section>
   <details className="workspace-card p-4 text-sm"><summary className="cursor-pointer font-semibold">How to connect accounts and verify departures</summary>
    <ol className="mt-3 list-decimal space-y-2 pl-5">
     <li>Verify the person and intended access in Team. Match IDs individually, including Sales-only accounts. Leave uncertain matches unlinked.</li>
     <li>Generate a code here. In HRM open that employee as an admin. In Diversify open Project Work + as an admin. Confirm the exact user or task. Refresh after the next five-minute update.</li>
     <li>For role changes and exits, transfer delivery and appointments first. Review grants in Team, Sales, Diversify and the repository. Disable access in each source and verify sign-in denial. Keep links for verification.</li>
     <li>Review HRM employment dates and final pay separately. For rehires check new dates and approve current grants individually. Unlinking never removes access.</li>
    </ol>
   </details>
   {token&&<div role="status" className="sticky top-2 z-20 rounded-xl bg-slate-900 p-4 text-white">
     <b>{token.title} · {labels[token.src]} {token.k}</b>
     <p>Enter this code in the source app within 10 minutes. Keep it private.</p><code className="break-all select-all">{token.code}</code>
     <button className="ml-4 underline" onClick={()=>show(null)}>Hide code</button></div>}
   <div className="flex flex-wrap gap-2">{['Team','Review','Exits','Engineering','History'].map(v=>
    <button key={v} aria-pressed={view===v} className={button} onClick={()=>{choose(v);search('')}}>{view===v?'✓ ':''}{v}</button>)}</div>
   {view!=='History'&&<input aria-label="Filter records" placeholder="Search names, roles or IDs" value={query} onChange={e=>search(e.target.value)}/>}
   {view==='Engineering'?<>
    <p>Project Work owns delivery. A linked engineering update never approves release.</p>
    {!work.length&&<p>No matching delivery records.</p>}
    {work.map(w=><article className="workspace-card space-y-2 p-4" key={w.id}><strong>{w.name} · {w.label}</strong>
     <p className="text-sm">{w.stage} · {w.due||'No due date'} · {w.id}</p>
     {controls('diversify','task',w.id,w.name+' / '+w.label,data.links.find(l=>l.kind==='task'&&l.target===w.id),w.closed)}</article>)}
   </>:view==='History'?<>
    <p>Latest 50 link actions · Local time</p>
    {!data.events.length&&<p>No links changed yet.</p>}
    {data.events.map(e=><article key={e.id} className="workspace-card p-3 text-sm">{time(e.stamp)} · {e.action} · {labels[e.source]} {e.kind} · {e.target} · Owner {rows.find(p=>p.uid===e.actor)?.person||e.actor}</article>)}
   </>:<>
    <p className="text-sm">Current direct work, plans, open Sales tasks and upcoming meetings. Approved leave covers the next 30 days. Stale links require review.</p>
    {!filtered.length&&<p>No matching accounts.</p>}
    {filtered.map(p=><article key={p.uid} className="workspace-card space-y-3 p-4">
     <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-lg font-semibold">{p.person}</h3><small>{p.uid}</small></div>
      <strong>{p.availability}</strong></div>
     <p>Sphere · {p.sphereRole||'No team role'} &nbsp; Sales · {p.salesRole||'No direct role'}</p>
     <p>{p.sphere} delivery · {p.planned} planned · {p.contacts} contacts · {p.sales} follow-ups · {p.meetings} meetings</p>
     {p.state&&<p className="text-sm">Employment · {p.state.start||p.state.employment}{p.state.end?' to '+p.state.end:''} · Manager · {p.supervisor||'Unverified'}{p.state.leaving&&' · Exit '+p.state.leaving}</p>}
     {p.state?.away?.map(([a,b,mode],i)=><p key={i}>Cover · {a} to {b} · {mode}</p>)}
     {p.concerns.length>0&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{p.concerns.join(' · ')}</p>}
     {controls('hrm','account',p.uid,p.person,p.hr)}
     {controls('diversify','account',p.uid,p.person,p.dv)}
    </article>)}
   </>}
  </>}
 </section>
}

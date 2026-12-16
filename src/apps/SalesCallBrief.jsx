import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {callBrief,prospectClock} from '../data/salesCallBrief.js'
import './salesCallBrief.css'

function stamp(v){
 return v?new Date(v).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):''
}
function Source({url,children}){
 return url?<a href={url} target="_blank" rel="noreferrer">{children} ↗</a>:children
}
function Past({item}){
 const label=item.title?'Completed':item.outcome||item.kind||'Activity'
 return <div className="cb-past">
  <div><b>{label}</b><time>{stamp(item.completed_at||item.occurred_at)}</time></div>
  {item.title||item.summary!==label?<p>{item.title||item.summary}</p>:null}
  {item.seconds!=null&&<small>{item.seconds}s on the call</small>}
 {item.notes&&<p>{item.notes}</p>}
 {item.recap&&<details><summary>Recording summary{item.recap.partial?' · partial':''}</summary>
 {item.recap.statements?.map((s,i)=><p key={i}>{s.summary} · “{s.quote}”</p>)}
 {item.recap.actions?.map((s,i)=><p key={i}>Suggested follow-up · {s}</p>)}</details>}
 </div>
}
export default function CallBrief({row,dial,revision,count}){
 const [now,setNow]=useState(Date.now),[data,setData]=useState(null),[failed,fail]=useState(false),[refresh,reload]=useState(0)
 useEffect(()=>{
  const timer=setInterval(()=>setNow(Date.now()),15000)
  function changed(e){if(e.detail===row.id)reload(n=>n+1)}
  window.addEventListener('sales-audit-saved',changed)
  return ()=>{clearInterval(timer);window.removeEventListener('sales-audit-saved',changed)}
 },[row.id])
 useEffect(()=>{
  let live=true
  async function read(){
   try{
    const {data,error}=await supabase.rpc('sales_call_context',{target:row.id})
    if(!live)return
    if(error||!data)throw Error()
    setData({...data,contact:row.id});fail(false)
   }catch{if(live){fail(true);setData(null)}}
  }
  read()
  return ()=>{live=false}
 },[row.id,revision,refresh])
 const ctx=data?.contact===row.id?data:null
 const d=row.details||{}, b=callBrief(row,ctx?.audit), clock=prospectClock(d,now)
 const c=b.channels,report=row.intel?.report||{}
 const events=[...ctx?.history||row.history||[],...ctx?.completed||[]].sort((a,b)=>Date.parse(b.occurred_at||b.completed_at)-Date.parse(a.occurred_at||a.completed_at))
 return <div className="cb-summary">
 <div className="cb-meta"><span>{b.industry||'Contact'}</span><span>{count} more in queue</span></div>
 <h2>{b.firm}</h2>
 <div className="cb-phone"><b>{c.main||'No phone on file'}</b>{dial}</div>
 <div className="cb-people">
 <span>{d.main_phone?'Company phone':'Listed phone'} · {c.address?<><Source url={c.url}>{c.label}</Source> · <b>{c.address}</b> · {c.checked==='valid'?'Verified':c.checked||'Unverified'}</>:c.invalid?'Email failed verification':'Email unavailable'}</span>
 {row.email_stop&&<span>Email restricted</span>}
 </div>
 <div className="cb-people">
 {b.listed?<span>{b.ownerURL?'Owner':'Listed owner · unverified'} · <Source url={b.ownerURL}><b>{b.listed}</b></Source></span>:
 <span>{b.conflict?'Conflicting owner names · verify first':'Owner unconfirmed'}</span>}
 {c.ownerPhone&&<Source url={report.ownerPhone.url}>Direct · {c.ownerPhone}</Source>}
 {c.ownerEmail&&<Source url={report.ownerEmail.url}>{c.ownerEmail} · {report.ownerEmail.verified?'Verified':'Published'}</Source>}
 {b.listed&&!c.ownerPhone&&!c.ownerEmail&&<span>No confirmed direct contact</span>}
 {d.decision_maker&&b.decision!==b.listed&&<span>Decision maker · <b>{b.decision}</b></span>}
 {b.contact&&b.contact!==b.listed&&<span>Contact · <b>{b.contact}</b></span>}
 {c.alternate&&<span>Other line · {c.alternate}</span>}
 </div>
 {row.blocker&&<p className="cb-block" role="status">Calling unavailable · {row.blocker}</p>}
 {row.waiting?.length>0&&<p className="cb-block">Waiting on a teammate’s task</p>}
 <div className="cb-where"><span>{clock.place||'Location unknown'}</span>
 <time title={clock.zone}>{clock.time||'Local time unknown'}</time>
 {clock.estimate&&<small>Estimated from phone area code</small>}</div>
 <div className="cb-web">{b.site?<Source url={b.site}>{new URL(b.site).hostname.replace(/^www\./,'')}</Source>:'Website unavailable'}
 {d.category&&<span>{d.category}</span>}</div>
 {row.task&&<div className="cb-due"><b>{row.task.category==='promise'?'Promised callback':row.task.title}</b><time>Due {stamp(row.task.due_at)} · your time</time></div>}
 <div className="cb-guide">
 <div className="cb-meta"><span>Opening line</span><span>{b.label}</span></div>
 <blockquote>“{b.opener}”</blockquote>
 <h3>Opportunity to explore</h3><p>{b.angle}</p>
 <h3>Suggested service</h3><p className="cb-service">{b.service}</p>
 {b.follow&&<p>{b.follow}</p>}
 {b.quote&&<details><summary>Source evidence {b.date}</summary><Source url={b.url}>{b.quote}</Source></details>}
 {report.signals?.length>0&&<details><summary>Business details · {report.signals.length} findings</summary>
 {report.signals.map(s=><p key={s.label}><Source url={s.url}>{s.label}</Source> · {s.quote}</p>)}</details>}
 {row.intel&&row.intel.state!=='ready'&&<small>Research · {row.intel.state} {report.reason}</small>}
 {!row.intel&&row.preparation&&!['ready'].includes(row.preparation.state)&&<small>Website check · {row.preparation.state} {row.preparation.reason}</small>}
 </div>
 <div className="cb-history"><h3>Conversation &amp; follow-ups</h3>
 {typeof d.brief==='string'&&d.brief&&d.brief!==b.opener&&<p className="cb-notes">{d.brief}</p>}
 {d.notes&&<p className="cb-notes">{d.notes}</p>}
 {events.length?<Past item={events[0]}/>:<small>{ctx?'No previous activity recorded.':failed?'Recent history unavailable.':'Checking history…'}</small>}
 {events.length>1&&<details><summary>Earlier activity ({events.length-1})</summary>{events.slice(1).map((h,i)=><Past key={h.id||i} item={h}/>)}</details>}
 {failed&&<button type="button" onClick={()=>reload(n=>n+1)}>Retry full history</button>}
 </div>
 </div>
}

import {recap} from '../data/salesConversations.js'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {defaultKind} from '../data/salesDay.js'
import {extras} from '../data/salesGrowth.js'
import {prepareBrief} from '../data/salesPrecall.js'
import {prepareSite,webCheck} from '../data/salesPrecallQueue.js'
import {prospectClock,link} from '../data/salesCallBrief.js'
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
export default function CallBrief({row,dial,email,revision,count,actor}){
 const [tab,setTab]=useState('Activity')
 const [scan,setScan]=useState(),[deep,setDeep]=useState(null)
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
 useEffect(()=>{
  let live=true,timer,attempts=0
  async function readSite(){
   let result=await prepareSite(actor,row)
   if(!result?.report?.pages?.length&&!row.blocker&&!row.declined){
    const previous=await webCheck({action:'matched',method:'search',contact:row.id}).catch(()=>null)
    if(previous?.report?.discovered)result=previous
   }
   if(!live)return
   setScan(result)
   if(result?.outcome==='pending'&&attempts++<5)timer=setTimeout(readSite,10000)
  }
  readSite()
  function updated(e){
   if(e.detail.contact!==row.id)return
   if(e.detail.site){live=false;clearTimeout(timer);setScan(e.detail.site)}
   if(e.detail.deep)setDeep(e.detail.deep)
  }
  window.addEventListener('sales-research-result',updated)
  return ()=>{live=false;clearTimeout(timer);window.removeEventListener('sales-research-result',updated)}
 },[actor,row])
 useEffect(()=>{
  let live=true
  webCheck({action:'recent',method:'search',contact:row.id}).then(value=>{
   if(live&&value?.report)setDeep(prev=>Date.parse(prev?.started)>Date.parse(value.started)?prev:value)
  }).catch(()=>{})
  return ()=>{live=false}
 },[row.id])
 const ctx=data?.contact===row.id?data:null
 const d=row.details||{}, b=prepareBrief(row,ctx?.audit,scan,deep), clock=prospectClock(d,now)
 useEffect(()=>{
  window.dispatchEvent(new CustomEvent('sales-contact-brief',{detail:{row,brief:prepareBrief(row,ctx?.audit,scan,deep)}}))
 },[row,ctx,scan,deep])
 const c=b.channels,report=row.intel?.report||{}
 const channel=defaultKind(row)
 const writing=['Email','WhatsApp','LinkedIn'].includes(channel)
 const last=recap(ctx?.history||row.history||[])
 const events=[...ctx?.history||row.history||[],...ctx?.completed||[]].sort((a,b)=>Date.parse(b.occurred_at||b.completed_at)-Date.parse(a.occurred_at||a.completed_at))
 return <div className="cb-summary">
 <div className="sf-heading">
 <span className="sf-avatar">{b.firm.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()}</span>
 <div><h2>{b.firm}</h2><small>{[row.signals?.[0]?.location||clock.place,clock.time+(clock.estimate?' (est.)':'')].filter(Boolean).join(' · ')||'Location unknown'}</small></div>
 <div className="cb-phone">{dial}</div></div>
 <div className="sf-person"><b>{row.name!==b.firm?row.name:d.decision_maker||b.listed||'Company contact'}</b>
 <span>{writing?(row.reply?channel+' reply':channel+' follow-up'):c.main||'No phone on file'}</span>{c.address&&<span>{c.address}</span>}</div>
 {email}
 {row.blocker&&<small role="status">Calling unavailable · {row.blocker}</small>}
 {row.task&&<div className="cb-due"><b>{row.task.title||'Promised follow-up'}</b><time>Due {stamp(row.task.due_at)} · your time</time></div>}
 {!!row.signals?.length&&<section className="sf-signals"><h3>{row.signals.some(s=>s.role)?'Hiring activity':'Campaigns'}</h3>
 {row.signals.map(s=><div key={s.id}><span><Source url={link(s.url)}>{s.role||s.campaign}</Source>
 <small>{[s.location,s.posted,s.source,s.sheet,s.sheet_row&&'Row '+s.sheet_row].filter(Boolean).join(' · ')}</small></span>
 <b>{s.business} · {s.campaign}</b></div>)}</section>}
 <div className="sf-tabs">{['Activity','Notes','Tasks','Research'].map(x=><button type="button" key={x} aria-pressed={tab===x} onClick={()=>setTab(x)}>{x}</button>)}</div>
 <div hidden={tab!=='Tasks'}>{row.tasks.length?row.tasks.map(t=><div key={t.id} className="cb-past">{t.title} · {stamp(t.due_at)}</div>):'No open tasks'}</div>
 <div hidden={tab!=='Notes'} className="cb-notes">{d.brief||d.notes||(events.some(x=>x.kind==='Note')?'':'No contact notes')}{d.brief&&d.notes&&<p>{d.notes}</p>}{events.filter(x=>x.kind==='Note').map((e,i)=><Past key={i} item={e}/>)}</div>
 <div hidden={tab!=='Research'}>
 <div className="cb-meta"><span>{b.industry||'Contact'}</span><span>{count} more in queue</span></div>
  {last&&<section className="cb-past"><div><b>Last call · {last.outcome||'Logged'}</b><time>{stamp(last.at)}</time></div>
 <p>{last.text}</p><small>{last.source}</small>
 {last.previous&&<p>Previous conversation · {stamp(last.previous.at)} · {last.previous.text}</p>}</section>}
 <div className="cb-people">
 <span>{c.main&&<>{d.main_phone?'Company phone':'Listed phone'}{writing?' · '+c.main:''} · </>}{c.address?<><Source url={c.url}>{c.label}</Source> · <b>{c.address}</b> · {c.checked==='valid'?'Verified':c.checked||'Unverified'}</>:c.invalid?'Email failed verification':'Email unavailable'}</span>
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
 {row.blocker&&(c.main||row.blocker!=='Check number')&&<p className="cb-block" role="status">Calling unavailable · {row.blocker}</p>}
 {row.waiting?.length>0&&<p className="cb-block">Waiting on a teammate’s task</p>}
 <div className="cb-where"><span>{clock.place||'Location unknown'}</span>
 <time title={clock.zone}>{clock.time||'Local time unknown'}{clock.estimate?' (est.)':''}</time>
 {b.site&&<Source url={b.site}>{new URL(b.site).hostname.replace(/^www\./,'')}</Source>}
 {d.category&&<span>{d.category}</span>}</div>
 <div className="cb-guide">
 <div className="cb-meta"><span>Contact brief</span><span>{writing&&row.blocker?'Saved context':b.audit.status}</span></div>
 <p className="so-angle">{b.angle}</p>
 {b.audit.strength&&<small>{b.audit.strength}</small>}
 {scan===undefined&&b.site&&<small role="status">Checking the website…</small>}
 {scan?.outcome==='pending'&&<small role="status">Website check in progress</small>}
 {scan&&scan.outcome!=='pending'&&!scan.report?.pages?.length&&<small>No fresh website match. Confirm details before quoting.</small>}
 {b.quote&&<div className="so-evidence"><Source url={b.url}>{b.quote}</Source> {b.date}</div>}
 <h3>Suggested service</h3><p className="cb-service">{b.service}</p>
 {writing?<><h3>Next step</h3><p>{row.reply?'Read the latest message and check any open promise before replying.':
  'Check previous messages and confirm the recipient before writing.'}</p></>:channel==='Call'&&<><h3>Opening line</h3><blockquote>“{b.opener}”</blockquote></>}
 <details><summary>Two backup questions</summary>
 {b.audit.backups.map(q=><p key={q}>{q}</p>)}</details>
 <div className="cb-ask"><button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('sales-ask-anka',{detail:row.id}))}>Ask Anka ↗</button>
 {!row.blocker&&!row.declined&&<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('sales-website-request',{detail:row.id}))}>{d.website||d.company_website||b.site?'Check website':'Find website'}</button>}
 <small>{scan?.started?'Checked '+stamp(scan.started):b.site?'Website research':'No website on file'}</small></div>
 <details><summary>Full audit &amp; talking points</summary>
 <div className="cb-grid">{b.audit.areas.map(({name,item,ask})=><div key={name}>
 <b>{name}</b>
 {item?<p><Source url={item.url}>{item.proof}</Source> <small>{item.date}</small></p>:<small>Needs confirmation</small>}
 <p>{ask}</p></div>)}</div>
 <small>Links show what appeared on the pages checked. Confirm live listings, profile activity and search performance separately.</small>
 {b.checks.slice(1).filter(c=>!b.audit.areas.some(a=>a.item===c)).map(x=><p key={x.kind}><b>{x.title}</b><br/><Source url={x.url}>{x.proof}</Source> · {x.date}</p>)}
 {b.plan&&<div className="cb-marketing"><h3>HVAC · Growth &amp; Marketing</h3>
 {b.plan.map(x=><div key={x.name}><b>{x.name}</b>
 {x.source?<p><Source url={x.source.url}>{x.source.proof}</Source> · {x.source.date}</p>:<small> · Confirm with the contact</small>}
 <p>{x.ask}</p><small>{x.scope}</small></div>)}
 <p>{extras}</p><small>Client approval before publication. No guaranteed rankings or call volume.</small></div>}
 <h3>If they’re busy</h3><p>{b.busy}</p>
 {b.follow&&<h3>Next question</h3>}
 {b.follow&&<p>{b.follow}</p>}
 {!report.refresh_failed&&report.signals?.map(s=><p key={s.label}><Source url={s.url}>{s.label}</Source> · {s.quote}</p>)}
 {deep?.report?.answer&&<><h3>Last web answer · verify before quoting</h3><p>{deep.report.answer.text}</p>
 {deep.report.answer.sources.map(u=><p key={u}><Source url={u}>{new URL(u).hostname}</Source> · {stamp(deep.started)}</p>)}</>}
 {scan?.report?.pages?.map(p=><p key={p.url}><Source url={p.url}>{new URL(p.url).pathname}</Source> · {p.basis} · {p.date}</p>)}
 </details>
 {row.intel&&row.intel.state!=='ready'&&<small title={report.reason}>Research · {row.intel.state}</small>}
 {!row.intel&&row.preparation&&row.preparation.state!=='ready'&&<small title={row.preparation.reason}>Website · {row.preparation.state}</small>}
 </div>
 </div>
 <div hidden={tab!=='Activity'} className="cb-history">
  {events.length?events.slice(0,2).map((e,i)=><Past key={i} item={e}/>):<small>{ctx?'No previous activity recorded.':failed?'Recent history unavailable.':'Checking history…'}</small>}
 {(d.brief||d.notes)&&<details><summary>Contact notes</summary>
  {typeof d.brief==='string'&&d.brief&&d.brief!==b.opener&&<p className="cb-notes">{d.brief}</p>}
  {d.notes&&<p className="cb-notes">{d.notes}</p>}</details>}
 {events.length>2&&<details><summary>Earlier activity ({events.length-2})</summary>{events.slice(2).map((h,i)=><Past key={h.id||i} item={h}/>)}</details>}
 {failed&&<button type="button" onClick={()=>reload(n=>n+1)}>Retry full history</button>}
 </div>
 </div>
}

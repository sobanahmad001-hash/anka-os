import {reviewIndex,changesSince} from '../data/ownerBrief.js'
import MyHR from '../components/MyHR.jsx'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {useOrganization} from '../context/OrganizationContext.jsx'
import {supabase} from '../lib/supabase.js'
import {useWorkingDraft} from '../hooks/useWorkingDraft.js'
import {ownerSnapshot,contextTitle,loadOwner,reference,scopeOf,selections,showTime} from '../data/ownerWorkshop.js'
import OwnerChat,{useOwnerModels} from '../components/OwnerChat.jsx'
import OwnerRecord,{workRead} from '../components/OwnerRecord.jsx'
import './ownerWorkshop.css'

const nav=['Today','Decisions','Calendar','Performance','Team capacity','Daily wrap-up']
const paths=['M3 11L12 3L21 11M6 10V21H18V10','M4 4H20V20H4ZM8 12L11 15L16 9','M3 5H21V21H3ZM3 10H21M8 3V7M16 3V7','M4 20V13M11 20V4M18 20V9','M2 20Q2 13 8 13T14 20M5 7A3 3 0 1 0 11 7A3 3 0 1 0 5 7M15 5Q21 7 15 10M16 14Q21 14 21 20','M4 12A8 8 0 1 0 20 12A8 8 0 1 0 4 12M12 7V12L16 14']
const recordTypes=['project','work','contact','deal']
function Rows({items,go,empty='Nothing to review here.'}){
 return items.length?items.map((e,i)=><button className="ow-row" key={i} onClick={()=>go(e.target)}>
 <span><small>{e.scope}{e.at?' · '+showTime(e.at,'Asia/Karachi'):''}</small><b>{e.title}</b><small>{e.note}</small></span>
 <span><em data-warn={e.level<2}>{e.tag}</em> →</span></button>):<p>{empty}</p>
}
function Engineering(){
 const {activeOrganizationId:org}=useOrganization()
 const [result,set]=useState(null)
 const [open,toggle]=useState(false)
 useEffect(()=>{
  if(!org||!open)return
  const abort=new AbortController()
  async function read(){
   try{
    const {error,data}=await supabase.rpc('anka_people',{p_org:org}).abortSignal(abort.signal)
    if(error||!data)throw Error()
    const links=data.links.filter(l=>l.kind==='task'&&l.source==='diversify'&&l.remote)
    const paired=data.links.filter(l=>l.source==='hrm'&&l.kind==='account'&&l.remote)
    const current=paired.filter(l=>{const age=Date.parse(data.at)-Date.parse(l.observed);return age>=0&&age<1200000&&l.state?.status}).length
    const rows=data.work.flatMap(w=>{
     const link=links.find(l=>l.target===w.id)
     if(!link)return []
     const age=Date.parse(data.at)-Date.parse(link.observed)
     return [{id:w.id,title:w.name+' / '+w.label,observed:link.observed,status:age>=0&&age<1200000&&typeof link.state?.status==='string'?link.state.status:'Verify status'}]
    })
    if(!abort.signal.aborted)set({org,rows,current,paired:paired.length,at:data.at})
   }catch{if(!abort.signal.aborted)set({org,error:true})}
  }
  read()
  const timer=setInterval(read,60000)
  return ()=>{abort.abort();clearInterval(timer)}
 },[org,open])
 return <section className="rounded-xl border p-4 my-4 text-left" aria-label="Engineering">
 <div className="ow-between"><button type="button" aria-expanded={open} onClick={()=>{set(null);toggle(!open)}}>People and Diversify · Check links {open?'−':'+'}</button>
 <a href="https://anka-diversify-os-production.up.railway.app/" target="_blank" rel="noreferrer">Open engineering ↗</a></div>
 {open&&<div className="pt-3 text-sm">{!result||result.org!==org?'Checking linked tasks…':result.error?'Sync unavailable. Check People and Diversify directly.':!result.rows.length?'No confirmed engineering links.':result.rows.map(r=><div className="py-2 border-t" key={r.id}><b>{r.title}</b><p>{r.status} · {r.observed?showTime(r.observed,'Asia/Karachi')+' PKT':'No update'}</p></div>)}
 {result?.org===org&&!result.error&&<p>People · {result.current} current of {result.paired} linked accounts · {showTime(result.at,'Asia/Karachi')} PKT. <Link to="/users?view=people">Review coverage ↗</Link></p>}
 <small>Task status only. Release and acceptance are reviewed in Diversify.</small></div>}
 </section>
}
function ReviewPoint({brief,storage,partial}){
 const [data,set]=useState(null)
 useEffect(()=>{
  let live=true
  if(!partial)reviewIndex(brief).then(index=>{
   if(!live)return
   const previous=JSON.parse(localStorage.getItem(storage)||'null')
   set({index,previous})
  }).catch(()=>{if(live)set({error:true})})
  return ()=>{live=false}
 },[brief,storage,partial])
 if(partial)return <p>Incomplete view. Your last review is unchanged.</p>
 if(!data)return null
 if(data.error)return <p>Review history unavailable on this device.</p>
 const change=changesSince(data.index,data.previous)
 return <div className="ow-note">
 <p>{change?'Since '+showTime(change.at,'Asia/Karachi')+' PKT · '+change.added+' new or changed · '+change.absent+' no longer shown':'First review on this device'}</p>
 <button className="ow-link" disabled={data.previous?.at===brief.checked} onClick={()=>{
  try{localStorage.setItem(storage,JSON.stringify(data.index));set({...data,previous:data.index})}
  catch{set({error:true})}
 }}>{data.previous?.at===brief.checked?'Reviewed on this device':'Mark snapshot reviewed'}</button>
 </div>
}
function StrategyInbox({org}){
 const [pending,set]=useState(null)
 useEffect(()=>{
   let active=true
   async function review(){
     try{
       const {data,error}=await supabase.rpc('sphere_owner_reviews',{p_org:org})
       if(active)set(error||!Array.isArray(data)?false:data)
     }catch{if(active)set(false)}
   }
   review()
   return ()=>{active=false}
 },[org])
 if(!pending)return <p role="status">{pending===false?'Strategy reviews unavailable. Open Projects to check.':'Checking strategy reviews…'}</p>
 return <details><summary>Strategy reviews · {pending.length}</summary>
   {pending.map(r=><p key={r.project_id+r.channel}><Link to={'/sphere/workspace/projects/'+r.project_id+'?tab=strategy&strategyChannel='+encodeURIComponent(r.channel)}>{r.name} · {r.channel} · v{r.revision}</Link></p>)}
 </details>
}
function Home({s,go,name,issues,storage,org}){
 const lead=s.brief.rows[0]
 return <div className="ow-home">
 <div className="ow-sun" aria-hidden="true"><svg viewBox="-24 -24 48 48">{Array.from({length:12},(_,i)=><path key={i} d="M0 7V20" transform={'rotate('+30*i+')'}/>)}</svg></div>
 <h1>Good {new Date().getHours()<12?'morning':new Date().getHours()<18?'afternoon':'evening'}{name?', '+name:''}.</h1>
 <p>{s.plans.length} projects loaded · {s.summary?s.contacts.length+' Sales contacts':'Sales unavailable'} · {s.brief.rows.length} decisions</p>
 <div className="ow-highlight">
 <div><small>{lead?lead.scope+'   /   '+lead.tag:issues.length?'Partial briefing':'All Anka'}</small>
 <h3>{lead?<button onClick={()=>go(lead.target)}>{lead.title}</button>:'Your daily briefing'}</h3><p>{lead?.note||'Review the available records across Sales and Sphere.'}</p></div>
 <button className="ow-action" onClick={()=>go({type:'Decisions'})}>Brief me　→</button></div>
 <ReviewPoint key={storage+s.brief.checked} brief={s.brief} storage={storage} partial={!!issues.length}/>
 <StrategyInbox key={org+s.brief.checked} org={org}/>
 <Engineering/>
 {s.brief.rows.length>1&&<><h3>Next decisions</h3><Rows items={s.brief.rows.slice(1,3)} go={go}/></>}
 <p>{s.brief.independent} Sphere items have no current blocker for preparation. Release requires separate review.</p>
 <div className="ow-quick">
 {[[s.work.filter(w=>w.review),'Awaiting review'],[s.work.filter(w=>!w.done&&!w.r.writer),'No writer'],[s.work.filter(w=>w.overdue),'Overdue'],[s.work.filter(w=>w.held),'On hold']].map(([items,label])=>
 <details key={label}><summary>{label} · {items.length}</summary>
 {items.length===0?'No matches in loaded work':items.map(item=><button key={JSON.stringify(item.target)} onClick={()=>go(item.target)}>{item.p.name} · {item.r.title}</button>)}</details>)}
 </div>
 <div className="ow-between"><Link to="/sphere/portfolio">Projects</Link><Link to="/sphere/work-calendar">Calendar</Link><Link to="/sphere/reports">Reports</Link><Link to="/oauth/consent">ChatGPT access</Link><Link to="/settings#workspace-model-controls">Usage & spending</Link></div>
 </div>
}
function Directory({s,t,go}){
 const [filter,set]=useState(''),[limit,more]=useState(24)
 const sales=t.type==='Sales'
 const items=sales?[...s.deals.map(d=>({title:d.name,note:d.milestone||d.stage,tag:d.state,scope:'Deal',target:{type:'deal',id:d.id}})),
 ...s.contacts.map(c=>({title:c.name,note:[c.details.company_name,c.label].filter(Boolean).join(' · '),tag:'Contact',scope:'Sales',target:{type:'contact',id:c.id}}))]
 :s.plans.map(p=>({title:p.name,note:p.services.map(a=>a.name).join(' · ')||'Open project plan',scope:p.decisions[1]?'Active plan':'Discovery',tag:p.cards.length+' records',target:{type:'project',id:p.project}}))
 const results=items.filter(i=>[i.title,i.note,i.tag].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
 return <>
 <input type="search" aria-label="Search records" placeholder={sales?'Find a contact, deal or status…':'Find a project or service…'} value={filter} onChange={e=>{set(e.target.value);more(24)}}/>
 <div className="ow-pills"><Link to={sales?'/sphere/sales':'/sphere/portfolio'}>{sales?'Full Sales workspace':'Projects and setup'} ↗︎</Link>
 {sales&&<button onClick={()=>go({type:'Performance'})}>Performance</button>}</div>
 <Rows items={results.slice(0,limit)} go={go} empty="No matching records loaded."/>
 {results.length>limit&&<button className="ow-link" onClick={()=>more(limit+24)}>Show more · {results.length-limit} remaining</button>}
 </>
}
function Performance({s,go}){
 if(!s.summary)return <p>Sales data unavailable.</p>
 const {total,agents,money,incomplete}=s.summary
 return <>
 <p>All available Sales activity · current contact inventory</p>
 {['calls','connected','booked','held','won'].map((k,i)=><div className="ow-stat" key={k}>
 <span>{['Calls','Connected','Bookings','Meetings held','Deals won'][i]}</span><b>{total[k]}</b>
 <progress max={Math.max(1,total.calls,total[k])} value={total[k]}/></div>)}
 <h3>By agent</h3>
 {agents.map(a=><p key={a.id}><b>{a.label}</b><br/>{a.calls} calls · {a.connected} connected · {a.booked} booked · {a.due} due</p>)}
 {money.map(m=><p key={m.currency}>{m.currency} · Open {(m.open/100).toFixed(2)} · Won {(m.won/100).toFixed(2)}</p>)}
 {!!incomplete&&<p>Missing amount or currency · {incomplete}</p>}
 <button className="ow-link" onClick={()=>go({type:'Sales'})}>Open Sales records →</button>
 </>
}
function Panel({t,s,go,...props}){
 if(recordTypes.includes(t.type))return <OwnerRecord {...{t,s,go,...props}}/>
 if(['Sales','Sphere'].includes(t.type))return <Directory {...{t,s,go}}/>
 if(t.type==='Performance')return <Performance {...{s,go}}/>
 if(t.type==='Calendar')return <>
 <p>Sales meetings, follow-ups and Sphere deadlines · {'Asia/Karachi'}. Project dates have no time of day.</p>
 {!s.events.some(e=>e.tag==='Meeting')&&s.summary&&<div className="ow-note">No pending or accepted Sales meetings recorded.</div>}
 <Rows items={s.events} go={go} empty="No scheduled work in the loaded records."/></>
 if(t.type==='Team capacity')return <>
 <p>Current project records by writer. Unassigned records include work that may already be approved. Available hours are unknown.</p>
 {s.people.map(a=><div key={a.id} className="ow-note"><b>{a.name}</b><p>{a.open} records · {a.dated} dated · {a.late} overdue</p></div>)}
 <h3>Sales follow-ups</h3>
 {s.summary?.agents.map(a=><p key={a.id}>{a.label} · {a.assigned} contacts · {a.due} due now</p>)}
 <button className="ow-link" onClick={()=>go({type:'Sphere'})}>Review assignments →</button></>
 return <>
 {t.type==='Daily wrap-up'&&<><p>Current state · independent of when a record was changed</p>
 <div className="ow-note"><b>Sphere</b><p>{s.work.filter(w=>w.done).length} verified or delivered · {s.work.filter(w=>w.held).length} held or awaiting reconciliation</p>
 <b>Sales</b><p>{s.summary?s.summary.total.held+' meetings held · '+s.summary.total.won+' deals won across all available history':'Data unavailable'}</p></div></>}
 <p>Checked {showTime(s.brief.checked,'Asia/Karachi')} PKT · Open a decision to see the original record.</p>
 <Rows items={s.brief.rows.slice(0,3)} go={go} empty="No decisions flagged in the available records."/>
 {s.brief.rows.length>3&&<details><summary>Other decisions · {s.brief.rows.length-3}</summary><Rows items={s.brief.rows.slice(3)} go={go}/></details>}
 <p>{s.brief.independent} Sphere items can continue preparation.</p>
 <details><summary>Original flags · {s.decisions.length}</summary><Rows items={s.decisions} go={go}/></details>
 <Engineering/>
 </>
}

const prompts={
 contact:[['Call brief','Prepare my discovery call. Separate recorded facts from three questions to ask.'],['Proposal','Draft a one-page proposal from verified details. Flag missing scope, price and timeline.']],
 deal:[['Review scope','Summarize what is confirmed and what still needs agreement.'],['Handoff','Draft a delivery brief. Exclude internal sales notes and flag missing commitments.']],
 project:[['Discovery','List three unanswered discovery questions and suggest what we could research.'],['Priorities','Which dependencies matter most for this project?']],
 work:[['Improve copy','Suggest a clearer version of the supplied copy. Preserve facts and flag unsupported claims.'],['Design note','Draft a short note to the designer. Ask for any missing visual evidence.']],
}
const defaultPrompts=[['Brief me','Summarize the priorities in this view and what is safe to delegate.'],['Find gaps','Which information is missing before I can decide?']]
function Desk({s,t,go,org,actor,refresh,models,cache,chat,busy,onBusy,pin,pinned,issues}){
 const k=JSON.stringify(t),name=contextTitle(t,s),record=recordTypes.includes(t.type)
 const [loaded,set]=useState(null)
 const detail=loaded?.source===s?loaded.value:null
 useEffect(()=>{if(t.type!=='work')return
  let ok=true
  workRead(t).then(r=>{if(ok)set({source:s,value:r})}).catch(()=>{if(ok)set(null)})
  return()=>{ok=false}
 },[t,s])
 const draft=useWorkingDraft('owner/'+org+'/'+k,'',t.type==='work'?s.work.find(w=>w.p.project===t.id&&w.r.id===t.card)?.r.version:null,!!name)
 const panel=useRef(null)
 if(!name)return <div className="ow-home"><p>The record is unavailable.</p><button onClick={()=>go({type:'Today'})}>Return home</button></div>
 const scope=scopeOf(t)
 const context=reference(t,s,detail)
 const first=s.brief.rows.find(d=>scope==='All Anka'||d.scope===scope)
 const intro=t.type==='contact'?'Prepare a call or draft a follow-up. Notes stay private until you save them to Sales.':
 t.type==='deal'?'Review the current deal and handoff status. Confirm the destination before transferring material.':
 t.type==='work'?'Review the shared work here. Draft privately, then choose what to share. Approval and release are separate.':
 t.type==='project'?'Review discovery, assignments and approvals on this project.':
 first?first.title+' · '+first.note:'No pending decision in the loaded records.'
 const moveDraft=value=>{
  if(draft.value&&!window.confirm('Replace your current private draft with this reply?'))return
  draft.setValue(value);go(t,false)
  requestAnimationFrame(()=>panel.current?.querySelector('.ow-draft textarea')?.focus())
 }
 return <div className="ow-desk" data-chat={chat}>
 <OwnerChat sphere={scope==='Sphere'} {...{org,actor,models,cache,busy,onBusy,intro}} scopeKey={k} context={{...context,partial:!!issues.length}} title={record?name:t.type==='Decisions'?'What needs you today?':name}
 prompts={prompts[t.type]||defaultPrompts} onDraft={record&&t.type!=='project'?moveDraft:null}>
 {!record&&first&&<button className="ow-focus" onClick={()=>go(first.target)}><small>{first.scope} · {first.tag}</small><b>{first.title} →</b></button>}
 {t.type==='work'&&<button className="ow-link" onClick={()=>go({type:'project',id:t.id})}>← Back to project</button>}
 {record&&<div className="ow-note">Private to your account. Check the attached summary before sending. {t.type==='work'&&!detail?'Copy unavailable in chat.':''}</div>}
 </OwnerChat>
 <section ref={panel} className="ow-panel ow-scroll" aria-label="Working record">
 <div className="ow-between"><small>{scope}　/　{record?t.type:'Overview'}</small>
 {record&&<button className="ow-link" onClick={()=>pin(t)}>{pinned?'Unpin':'Pin work'}</button>}</div>
 <h2>{name}</h2>
 <Panel {...{t,s,go,org,actor,refresh,detail,draft}}/>
 </section></div>
}
function getPins(key){try{const p=JSON.parse(localStorage.getItem(key));return Array.isArray(p)?p.filter(x=>recordTypes.includes(x?.type)).slice(0,10):[]}catch{return []}}
export default function OwnerWorkshop(){
 const {user,profile,signOut}=useAuth()
 const {activeOrganizationId:org,requestSignal}=useOrganization()
 const actor=user.id,storage='anka:owner:pins:'+org+':'+actor
 const [pins,store]=useState(()=>getPins(storage)),[recent,remember]=useState([])
 const [cache]=useState(()=>new Map())
 const [raw,load]=useState(null),[cycle,update]=useState(0),[loading,spin]=useState(true)
 const [menu,toggle]=useState(false),[chat,ask]=useState(false),[t,select]=useState({type:'Today'}),[busy,onBusy]=useState(false)
 const models=useOwnerModels(org,requestSignal)
 const s=useMemo(()=>raw&&ownerSnapshot(raw.board,raw.plans,raw.updated),[raw])
 useEffect(()=>{
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  requestSignal.addEventListener('abort',cancel)
  spin(true)
  loadOwner(supabase,org,controller.signal).then(data=>{if(!controller.signal.aborted)load(data)}).catch(()=>{if(!controller.signal.aborted)load({board:null,plans:[],updated:Date.now(),issues:['Could not read the workspace. Refresh to retry.']})}).finally(()=>{if(!controller.signal.aborted)spin(false)})
  return()=>{cancel();requestSignal.removeEventListener('abort',cancel)}
 },[org,requestSignal,cycle])
 function refresh(){update(x=>x+1)}
 const key=JSON.stringify(t),pinned=pins.some(x=>JSON.stringify(x)===key)
 function go(next,showChat=false){
  if(busy)return
  if(key!==JSON.stringify(next)){
   if(document.querySelector('.ow-panel .sp-body')&&!window.confirm('Leave this plan? Save any edits first.'))return
   select(next)
   if(recordTypes.includes(next.type))remember(a=>[next,...a.filter(x=>JSON.stringify(x)!==JSON.stringify(next))].slice(0,5))
  }
  toggle(false);ask(showChat)
 }
 function pin(item){
  const next=pinned?pins.filter(x=>JSON.stringify(x)!==key):[item,...pins].slice(0,10)
  store(next);try{localStorage.setItem(storage,JSON.stringify(next))}catch{ /* Pins still work for this visit. */ }
 }
 const home=t.type==='Today'
 const side=(title,items)=><>{s&&items.some(a=>contextTitle(a,s))&&<><small>{title}</small>{items.map(item=>contextTitle(item,s)&&<button key={JSON.stringify(item)} aria-pressed={key===JSON.stringify(item)} onClick={()=>go(item)}>
 <i>{scopeOf(item)[0]}{scopeOf(item)==='Sales'?'a':'p'}</i><span>{contextTitle(item,s)}</span></button>)}</>}</>
 return <div className="ow" onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
 {menu&&<button className="ow-mask" aria-label="Dismiss navigation" onClick={()=>toggle(false)}/>}
 <aside data-open={menu}>
 <button className="ow-logo" onClick={()=>go({type:'Today'})}><svg viewBox="0 0 28 26" aria-hidden="true"><path d="M2 23L14 3L26 23H14"/></svg><b>Anka</b> OS</button>
 <button className="ow-new" onClick={()=>go({type:'Decisions'},true)}>＋　Ask Anka</button>
 {nav.map((type,i)=><button key={type} aria-pressed={t.type===type} onClick={()=>go({type})}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={paths[i]}/></svg>{type}</button>)}
 {side('Pinned work',pins)}{side('Recent',recent)}
 <small>Workspaces</small>
 <Link to="/sphere/sales">Sales workspace ↗︎</Link><Link to="/sphere/portfolio">Projects ↗︎</Link>
 <Link to="/assistant">Assistant history ↗︎</Link><Link to="/settings">Administration ↗︎</Link>
 <Link to="/sphere/workspace?classic=1">Classic workspace ↗︎</Link>
 <footer><strong>{profile?.full_name||'Owner'}</strong><small>Owner · Super Admin</small><button className="ow-link" onClick={signOut}>Sign out</button></footer>
 </aside>
 <main id="main-workspace">
 <header>
 <div className="ow-between"><button className="ow-mobile" onClick={()=>toggle(true)} aria-label="Open navigation">☰</button>
 <b>Owner overview</b><button className="ow-link" aria-label="Refresh workshop" disabled={loading||busy} onClick={refresh}>{loading?'Loading…':showTime(raw?.updated,'Asia/Karachi')+' PKT'+' ↻'}</button></div>
 <nav aria-label="Business">{selections.map((l,i)=><button key={l} aria-pressed={scopeOf(t)===l} onClick={()=>go({type:i?l:'Decisions'})}>{l}</button>)}<Link to="/users?view=people">Anka People</Link><a href="https://anka-diversify-os-production.up.railway.app/" target="_blank" rel="noreferrer">Diversify ↗</a><MyHR/></nav>
 </header>
 {!!raw?.issues.length&&<div className="ow-warning" role="alert">{raw.issues.join(' · ')}</div>}
 {!home&&<div className="ow-mobile ow-tabs">
 <button onClick={()=>go({type:'Today'})}>Today</button><button aria-pressed={chat} onClick={()=>ask(true)}>Chat</button><button aria-pressed={!chat} onClick={()=>ask(false)}>Work</button>
 </div>}
 {!s?<div role="status" className="ow-home">Checking Sales and Sphere…</div>:home?<Home org={org} storage={'anka:owner:review:'+org+':'+actor} s={s} go={go} name={profile?.full_name?.split(' ')[0]} issues={raw.issues}/>:<Desk key={key} {...{s,t,go,org,actor,refresh,models,cache,chat,busy,onBusy,pin,pinned}} issues={raw.issues}/>}
 </main></div>
}

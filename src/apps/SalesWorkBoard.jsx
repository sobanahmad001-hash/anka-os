import SalesLifecycle from './SalesLifecycle.jsx'
import SalesFocus from './SalesFocus.jsx'
import {nextInList,groupsFor,sourceTotals} from '../data/salesFocus.js'
import {exceptions} from '../data/salesDesk.js'
import CustomerRelationships from './SalesCustomerRelationships.jsx'
import {meetingAccess} from '../data/salesBusiness.js'
import {agentDay,defaultKind,needsReview} from '../data/salesDay.js'
import {VoiceOwner} from './SalesVoice.jsx'
import {meetingBrief,prepareBrief} from '../data/salesPrecall.js'
import {invoke} from '../data/salesCalendar.js'
import Calendar,{WorkshopDay,BookingTimes,GoogleMeeting} from './SalesCalendar.jsx'
import SalesProspects from './SalesProspects.jsx'
import {CheckedDial} from './SalesEmbeddedDialer.jsx'
import {warmQueue} from '../data/salesPrecallQueue.js'
import {ContactMailbox} from './SalesMailbox.jsx'
import CallBrief from './SalesCallBrief.jsx'
import {useState,useRef,useEffect} from 'react'
import {supabase} from '../lib/supabase'
import {queueItems,matches,nextContact,meetingLabel,localTime,receiptKey,eligibleCalls,teamSummary} from '../data/salesWork.js'
import './salesWork.css'

const display=(d,zone)=>d?new Date(d).toLocaleString(undefined,{timeZone:zone||undefined,dateStyle:'medium',timeStyle:'short'}):'Unscheduled'
const iso=v=>v?new Date(v).toISOString():null
function Time({value,zone}){
 let there=''
 try{if(zone)there=display(value,zone)+' '+zone}catch{there='Check prospect time zone'}
 return <small>{display(value)} local {there&&' / '+there}</small>
}
function BookingFields({m,board,row,bind,org,update,actor}){
 const field=(name,value='')=>bind?{...bind('meeting_'+name,value),name}:{name,defaultValue:value}
 const scopeId=m?.business_pipeline||field('pipeline').value||''
 const business=board.businesses?.find(b=>b.id===scopeId)
 const self=row.owner_id===actor&&board.businesses?.some(b=>b.id===scopeId&&b.rights?.includes('discovery'))
 return <>
 {bind&&board.businesses?.length>0&&<label>Business pipeline<select name="pipeline" value={scopeId} required onChange={e=>update({meeting_pipeline:e.target.value,meeting_owner:'',checkedSlot:null})}>
  <option value="">Choose a business</option>
  {board.businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
 </select></label>}
 <label>Closer<select {...field('owner',m?.closer||'')} required><option value="">Select closer</option>
 {self&&<option value={actor}>Run discovery myself</option>}{board.closers?.filter(c=>!business?.closers||business.closers.includes(c.id)).map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
 <label>Prospect time zone<input {...field('zone',m?.zone||row.details.prospect_zone||'')} required placeholder="America/New_York"/></label>
 {bind&&<BookingTimes org={org} update={update} zone={field("zone",row.details.prospect_zone||"").value} start={field("due").value}/>}
 <label>Starts · your time<input required type="datetime-local" {...field('due',localTime(m?.starts))}/></label>
 <label>Ends · your time<input required type="datetime-local" {...field('end',localTime(m?.ends))}/></label>
 <label>Invitation<select {...field('invite','pending')}><option value="pending">Pending</option><option value="sent">Sent externally</option><option value="confirmed">Manually confirmed</option></select></label>
 <label>Meeting link<input {...field('link',m?.link||'')} type="url" pattern="https://.+"/></label>
 <label>Business problem<input {...field('problem',m?.problem||'')} required/></label>
 <label>Prospect's answer<input {...field('answer',m?.answer||'')} required/></label>
 <label>Proposed next step<input {...field('step',m?.next_step||'')} required/></label>
 <small>Saving requests approval. The time is held for up to 15 minutes. The request remains visible until resolved. No invitation is sent.</small>
 </>
}
function localTimeAtProspect(zone){
 if(zone)try{return new Date().toLocaleString(undefined,{timeZone:zone,hour:'numeric',minute:'2-digit',timeZoneName:'short'})+' at prospect'}catch{ /* Check a missing or unsupported time zone before calling. */ }
 return 'Verify prospect time zone'
}

function Editor({org,row,actor,board,manager,run,busy,cache,revision,count,onChange}){
 const [mail,setMail]=useState('closed')
 const canEmail=manager||actor===row.owner_id
 const latest=[...(row.provider_calls||[])].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))[0]
 const suggested=latest?.summary?.startsWith('Telnyx ·')?latest.id:''
 const [savedDraft,setDraft]=useState(cache.draft||{})
 const review=needsReview(row)||!!(row.task?.category==='first'&&row.metrics?.touched)
 const marker=review?JSON.stringify([row.task.id,row.task.due_at,row.last_touch]):''
 const [ack,acknowledge]=useState('')
 const locked=review&&marker!==ack
 const draft={provider:review?'':suggested,kind:review?'Note':manager||suggested?'Call':defaultKind(row),...savedDraft}
 function update(values){cache.draft={...draft,...values};setDraft(cache.draft)}
 function bind(name,fallback=''){
  return {name,value:draft[name]??fallback,onChange:e=>{
   cache.draft={...draft,[name]:e.target.value};setDraft(cache.draft)
  }}
 }
 const [outcome,setOutcome]=useState(cache.outcome||''),[op,setOp]=useState(cache.op||'log')
 const [chosen,choose]=useState(cache.task)
 const initialTask=useRef(row.due<=Date.now()&&row.task?.assignee===actor?row.task.id:'')
 const implicitTask=!review&&!row.reply&&defaultKind(row)!=='Note'&&initialTask.current===row.task?.id?initialTask.current:''
 function pickResult(value){cache.outcome=value;setOutcome(value)}
 const meeting=op==='log'&&(draft.kind||'Call')==='Call'&&outcome==='Meeting requested'
 const booked=op==='book', closed=['Not interested','Wrong number','Do not call'].includes(outcome)
 const task=row.tasks.find(t=>t.id===(chosen??implicitTask))
 const isCall=op==='log'&&(draft.kind||'Call')==='Call'
 const campaignCall=isCall&&!!row.details.lead_campaign&&!!outcome&&!meeting&&!closed
 const followUpRequired=campaignCall||['Interested','Nurture','Callback requested'].includes(outcome)
 const manual=op==='log'&&['LinkedIn','WhatsApp'].includes(draft.kind)
 const suggestion={'Gatekeeper':'Ask for the best time to reach the decision maker','Interested':'Arrange discovery and verify the decision maker','Callback requested':'Call back at the promised time','No answer':'Retry at a different local time','Left voicemail':'Check for a reply before calling','Nurture':'Revisit the agreed timing'}[outcome]
 const people=[...board.agents||[],...board.closers||[]]
 const label=id=>id===actor?'Me':people.find(a=>a.id===id)?.label||'Team member'
 const submit=(event,extra={})=>{
  event.preventDefault()
  const form=event.currentTarget, values=Object.fromEntries(new FormData(form))
  return run(row.id,{...values,...extra,...(extra.op==='book'&&draft.checkedSlot===iso(values.due)?{checkedSlot:draft.checkedSlot}:{}),due:iso(values.due),end:iso(values.end)},event.nativeEvent?.submitter?.value==='next').then(ok=>{
   if(ok){form.reset?.();if(extra.op){cache.draft={};cache.outcome='';cache.task='';cache.op='log';setDraft({});setOp('log');setOutcome('');choose('')}}
  })
 }
 return <div className="sw-editor">
 {row.details.lead_campaign&&<p>{row.details.acquisition_source||'Campaign lead'} · {localTimeAtProspect(row.details.prospect_zone)} · {row.last_contact?'Last contact '+display(row.last_contact):'No prior contact logged'}</p>}
 {review&&<section className="sales-desk-card" aria-label="Review history">
  <h3>Review history before contact</h3>
  <p>{row.task.title} · Due {display(row.task.due_at)}</p>
  <p>Latest activity · {display(row.last_touch)} · {row.history?.[0]?.summary||'Check the contact timeline'}</p>
  {locked?<><p>Check what happened before deciding. No task will close automatically.</p>
   <button type="button" onClick={()=>{acknowledge(marker);cache.task='';choose('');cache.op='log';setOp('log')}}>Keep open</button>
   {['reschedule','complete'].map(kind=><button key={kind} type="button" onClick={()=>{cache.task=row.task.id;choose(row.task.id);cache.op=kind;setOp(kind);acknowledge(marker)}}>{kind==='reschedule'?'Reschedule':'Close with result'}</button>)}</>:<button type="button" onClick={()=>acknowledge('')}>Review again</button>}
 </section>}
 {!locked&&<div className="cb-layout">
 <CallBrief key={row.id} {...{row,revision,count,actor}}
  dial={<span className="cb-contact-buttons">
   {row.details?.phone&&!row.blocker&&!row.waiting.length&&<CheckedDial id={row.id} compact/>}
   <button className="sf-book" type="button" onClick={()=>{cache.op='book';setOp('book');requestAnimationFrame(()=>document.querySelector('.cb-form')?.scrollIntoView({block:'start'}))}}>Book meeting</button>
   <button className="sf-note" type="button" onClick={()=>{cache.op='log';setOp('log');pickResult('');bind('kind').onChange({target:{value:'Note'}});requestAnimationFrame(()=>document.querySelector('.cb-form textarea')?.focus())}}>Note</button>
   {canEmail&&<button type="button" className="cb-email" aria-expanded={mail==='open'} aria-controls="contact-mail" onClick={()=>setMail(mail==='open'?'hidden':'open')}>Email</button>}
  </span>}
  email={canEmail&&<div id="contact-mail" hidden={mail!=='open'}>
   {mail!=='closed'&&<ContactMailbox org={org} key={actor+row.id+JSON.stringify([row.details?.email,row.details?.verified_email,row.details?.public_email])} contact={row} actor={actor} draftCache={cache} onActivity={onChange}/>}
  </div>}/>
 <div className="cb-actions">
 <h3>Log outcome</h3>
 {needsReview(row)&&<p role="status">There’s activity after this task was due. Check history before closing it.</p>}
 {op==='log'&&draft.kind==='Email'&&<small>Logging an email only records activity. Use Email to send a message.</small>}
 {manual&&<p role="status">Log a {draft.kind} conversation that already happened. Nothing will be sent.</p>}
 {row.reply&&<small>Reply received · {row.reply_channel||'Email'}</small>}
 {row.email_stop&&<small>Email restricted</small>}
 {row.waiting.map(t=><p key={t.id}>Waiting on {label(t.assignee)} · {t.title} · {display(t.due_at)}</p>)}

 {row.tasks.filter(t=>t.id!==row.task?.id).map(t=><div className="sw-line" key={t.id}><b>{t.title} · {t.category}</b><Time value={t.due_at} zone={row.details.prospect_zone}/><small>{label(t.assignee)}</small></div>)}
 <form className={isCall&&!outcome&&!draft.provider?'cb-form sf-ready':'cb-form'} onSubmit={e=>submit(e,{op:meeting?'book':op,...(meeting?{call_result:outcome}:{}),task:task?.id||'',original:task?.due_at})}>
 <details className="so-options" open={needsReview(row)||op!=='log'||(draft.kind&&draft.kind!=='Call')||draft.direction==='incoming'}><summary>{op==='log'?(draft.kind||'Call')+' · '+(draft.direction==='incoming'?'Inbound':draft.direction===''?'Other':'Outbound')+' · '+(task?.title||'Edit activity'):op==='book'?'Request a meeting':'Task details'}</summary>
  <div className="cb-options"><label className="cb-field">Action<select value={op} onChange={e=>{cache.op=e.target.value;cache.outcome='';setOp(e.target.value);setOutcome('')}}>
 <option value="log">Log activity</option>{row.tasks.length>0&&<><option value="complete">Complete with result or next step</option><option value="reschedule">Reschedule</option></>}
 <option value="book">Book a meeting</option></select></label>
 {row.tasks.length>0&&<label className="cb-field">{op==='reschedule'?'Task to move':'Task to close'}<select required={['complete','reschedule'].includes(op)} value={task?.id||''} onChange={e=>{cache.task=e.target.value;choose(e.target.value)}}><option value="">Leave tasks open</option>{row.tasks.map(t=><option value={t.id} key={t.id}>{t.title} · {display(t.due_at)}</option>)}</select></label>}
 </div>
 {op==='log'&&<div className="cb-options"><label className="cb-field">Activity<select {...bind('kind','Call')} onChange={e=>{pickResult('');bind('kind').onChange(e)}}><option>Note</option><option>Call</option><option>Meeting</option><option>Email</option><option>LinkedIn</option><option>WhatsApp</option></select></label>
  {(isCall||manual)&&<label className="cb-field">{manual?'Message':'Call'} direction<select {...bind("direction","outgoing")}><option value="">Unknown / other</option><option value="outgoing">Outbound</option><option value="incoming">Inbound</option></select></label>}</div>}
 </details>
 {booked?<BookingFields actor={actor} row={row} board={board} bind={bind} org={org} update={update}/>:<>
  {isCall&&row.provider_calls?.length>0&&<label>Link existing call<select {...bind('provider')}><option value="">Separate manual call</option>{row.provider_calls.map(c=><option key={c.id} value={c.id}>{display(c.time)} · {c.summary}</option>)}</select></label>}
 {isCall&&<div className="cb-quick" role="group" aria-label="Quick outcomes">{['No answer','Left voicemail','Gatekeeper','Callback requested','Interested','Meeting requested','Nurture','Not interested','Wrong number','Do not call'].map(item=><button type="button" key={item} aria-pressed={outcome===item} onClick={()=>pickResult(item)}>{item}</button>)}</div>}
 {op!=='reschedule'&&<label className="sf-result">Outcome<select name="outcome" required={isCall} value={outcome} onChange={e=>pickResult(e.target.value)}><option value="">{isCall?'Select call result':'Choose if applicable'}</option>{['Connected','Busy',...(isCall?['Wrong number','Gatekeeper','Meeting requested','Do not call']:[]),'No answer','Left voicemail','Interested','Not interested','Callback requested','Nurture'].map(x=><option key={x}>{x}</option>)}</select></label>}
 {outcome==='Do not call'&&<p role="alert">Saving stops future calls. Record the request below.</p>}
 {outcome==='Wrong number'&&<small>This number will be excluded from the calling queue.</small>}
 <label className="sf-notes">{op==='reschedule'?'Reason':outcome==='Do not call'?'Do not call evidence':'Result or notes'}<textarea {...bind("note")} required={manual||op!=='log'||!outcome||outcome==='Do not call'}/></label>
 {meeting&&<BookingFields actor={actor} row={row} board={board} bind={bind} org={org} update={update}/>}
 {!closed&&!meeting&&<><details className="cb-follow" open={op==='reschedule'||followUpRequired||!!draft.due||!!draft.next} onInvalidCapture={e=>e.currentTarget.open=true}><summary>Schedule follow-up {followUpRequired?'· required':''}</summary>{(op==='reschedule'||followUpRequired||draft.due||draft.next)?null:<small>To schedule a follow-up, add a due time.</small>}
 {op!=='reschedule'&&<label>Next task<input {...bind("next")} placeholder="Optional with date" disabled={!!draft.provider&&isCall}/>{suggestion&&!draft.provider&&<button type="button" onClick={()=>bind("next").onChange({target:{value:suggestion}})}>Use suggestion · {suggestion}</button>}</label>}
 <label>Due · your time<input {...bind("due")} type="datetime-local" required={(!!draft.next&&!(isCall&&draft.provider))||op==='reschedule'||followUpRequired}/></label>
 {op!=='reschedule'&&<label>Prospect time zone<input {...bind("zone",row.details.prospect_zone||"")} placeholder="America/New_York"/></label>}</details></>}
 </>}
 <div className="cb-save"><button disabled={busy}>{booked||meeting?'Request acceptance':op==='reschedule'?'Reschedule':task?'Complete and save':manual||draft.kind==='Email'?'Log only':'Save activity'}</button>
 {op==='log'&&<button disabled={busy} className="cb-next" aria-label={meeting?'Request & Next':'Save & Next'} value="next">{meeting?'Request & Next':'Save & Next'} →</button>}</div>
 </form>
 </div></div>}
 <details><summary>Contact preferences {manager?'and ownership':''}</summary>
 <form onSubmit={e=>submit(e,{op:'stop'})}><label>Record explicit stop<select name="channel" required defaultValue=""><option value="">Choose scope</option><option value="phone">Phone</option><option value="email">Individual email</option><option value="all">All contact</option></select></label><label>Evidence<input name="note" required/></label><button disabled={busy}>Record restriction</button></form>
 {manager&&row.declined&&<form onSubmit={e=>submit(e,{op:'reopen'})}><label>Reason to reopen<input required name="note"/></label><button disabled={busy}>Reopen decline</button></form>}
 {manager&&<form onSubmit={e=>submit(e,{op:'transfer',previous:row.owner_id})}><label>Transfer with open tasks<select name="owner" required defaultValue=""><option value="">Select active rep</option>{board.agents?.filter(a=>a.id!==row.owner_id).map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label><label>Transfer reason<input name="note" required/></label><button disabled={busy}>Transfer</button></form>}
 </details>
 {row.meetings.map(m=>{
 const access=meetingAccess(board,m,actor,manager)
 const business=board.businesses?.find(b=>b.id===m.business_pipeline)
 return <section key={m.id}>
 {access.name&&<small>{access.name}</small>}
 <h3>{meetingLabel(m)} · {label(m.closer)}</h3><Time value={m.starts} zone={m.zone}/> – <Time value={m.ends} zone={m.zone}/>
 <p>Booked by {label(m.booked_by)} · Invite {m.invite} {m.link&&<a href={m.link} target="_blank" rel="noreferrer">Open meeting</a>}</p>
 {['pending','accepted'].includes(m.state)&&(manager||actor===m.closer||actor===m.booked_by)
  ?<MeetingPrep row={row} meeting={m}/>:<p>{m.problem} · {m.answer} · {m.next_step} {m.result}</p>}
 {['accepted','pending'].includes(m.state)&&<>
 <GoogleMeeting {...{org,actor,row,m,onChange}}/>
 {!m.calendar_state&&access.discovery&&m.state==='pending'&&<button disabled={busy} onClick={()=>run(row.id,{op:'accept',meeting:m.id,revision:m.revision})}>Accept manually · no invite</button>}
 {!m.calendar_state&&m.state==='accepted'&&m.invite!=='confirmed'&&(actor===m.closer||actor===m.booked_by)&&<form onSubmit={e=>submit(e,{op:'confirm',meeting:m.id,revision:m.revision})}><label>Calendar or meeting URL<input name="link" type="url" required pattern="https://.+" defaultValue={m.link}/></label><label>Prospect confirmation evidence<input name="note" required/></label><button disabled={busy}>Record confirmation</button></form>}
 {!m.calendar_state&&(manager||actor===m.booked_by)&&<><details><summary>Reschedule or update invitation</summary><form onSubmit={e=>submit(e,{op:'move',meeting:m.id,revision:m.revision})}><BookingFields actor={actor} row={row} board={board} m={m}/><button disabled={busy}>Update and request acceptance</button></form></details>
 <button disabled={busy} onClick={()=>run(row.id,{op:'cancel',meeting:m.id,revision:m.revision})}>Cancel meeting</button></>}
 {m.calendar_state!=='sending'&&access.discovery&&m.state==='accepted'&&<form onSubmit={e=>submit(e,{meeting:m.id,revision:m.revision})}><select aria-label="Attendance" name="op"><option value="held">Held</option><option value="missed">No-show</option></select><input aria-label="Discovery result" required name="note" placeholder="Result"/><label>Recovery time for no-show<input type="datetime-local" name="due"/></label><button disabled={busy}>Record attendance</button></form>}
 </>}
 {m.deal?<><p>Deal linked · Delivery requires administrator confirmation in Deals.</p>
 {access.decision&&<form onSubmit={e=>submit(e,{op:'decision',meeting:m.id,revision:m.revision})}>
 <small>Record an actual decision. Saving here never sends a proposal.</small>
 <label>Decision<select required name="decision"  defaultValue=""><option value="">Choose result</option>{access.proposal&&<option value="proposal">Proposal sent</option>}{access.negotiation&&<option value="negotiation">Negotiating</option>}<option value="nurture">Nurture</option>{access.close&&<><option value="lost">Lost</option><option value="won">Won</option></>}</select></label>
 <label>Evidence or loss reason<input name="note" required/></label>
 <label>Next action if open<input name="due" type="datetime-local"/></label>
 <button disabled={busy}>Record decision</button></form>}
 {m.handoff_requested_at&&<p>Delivery approval requested · {display(m.handoff_requested_at)}</p>}
 {access.handoff&&<form onSubmit={e=>submit(e,{op:'request_handoff',meeting:m.id,revision:m.revision})}>
 <label>Scope and commitments for review<textarea required name="note"/></label>
 <button disabled={busy}>Request delivery approval</button></form>}
 </>:access.pricing&&m.state==='held'&&<form onSubmit={e=>submit(e,{op:'qualify',meeting:m.id,revision:m.revision})}>
 <label>Opportunity<select name="deal"><option value="">Create new</option>{board.deals?.filter(d=>d.owner===actor&&d.state==='open'&&(!m.business_pipeline||m.business_pipeline===d.pipeline)).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
 {business?.services?.length>0&&<>
  <input type="hidden" name="catalog_revision" value={business.revision}/>
  <label>Service<select required name="service" defaultValue=""><option value="">Choose a service</option>{business.services.map(s=><option key={s}>{s}</option>)}</select></label>
 </>}
 <label>Scope<input name="note" required/></label><label>New deal amount<input name="amount" type="number" min="0" step=".01"/></label><label>Currency<input name="currency" defaultValue="USD"/></label>
 <label>Decision due<input name="due" type="datetime-local" required/></label><button disabled={busy}>Qualify and link</button></form>}
 </section>})}
 </div>
}
export default function WorkBoard({workspace,drafts,org,actor,revision,onChange,manager,contact,onOpen,onDeal,tasksOnly=false,onLeads,calendarOnly=false,lifecycleOnly=false,onCalendar}){
 const [calendar,viewCalendar]=useState(()=>calendarOnly||(!contact&&!tasksOnly&&new URLSearchParams(globalThis.location?.search).has('calendar')))
 const [historyOpen,setHistoryOpen]=useState(false)
 const deferHistory=!!manager&&!historyOpen
 const [reviewLimit,showReviews]=useState(10)
 const [reviewing,showPool]=useState(false)
 const local=useRef({})
 const cache=drafts?.get(contact?.id)||local.current
 useEffect(()=>{if(contact&&drafts)drafts.set(contact.id,cache)},[drafts,contact,cache])
 const [board,setBoard]=useState(),[error,setError]=useState(cache.error||''),[saved,setSaved]=useState(''),[busy,setBusy]=useState(false)
 const [q,search]=useState(''),[filter,select]=useState(tasksOnly?'Open tasks':manager?'All':'My priorities'),[limit,more]=useState(25),[now,tick]=useState(Date.now())
 const scoped=!!workspace, selection=workspace?.state
 const active=contact?.id
 useEffect(()=>{
  if(board&&!lifecycleOnly&&!manager&&!tasksOnly&&!calendar)return warmQueue(board,actor,active,now)
 },[board,manager,tasksOnly,actor,active,now,lifecycleOnly])
 const savingNow=useRef(false)
 const advanceFrom=useRef(null)
 const [advancing,setAdvancing]=useState(false)
 const pending=useRef(cache.pending||null)
 const [retryRead,retry]=useState(0),[readError,setReadError]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  let live=true,reading=false,backoff
  async function read(recover=true){
   if(!live||reading)return
   reading=true
   let result
   try{
    const fetchBoard=query=>query.abortSignal?query.abortSignal(controller.signal):query
    const fullBoard=()=>fetchBoard(scoped?supabase.rpc('sales_focus_board',{org}):supabase.rpc('sales_work_board',{org}))
    result=await (deferHistory?fetchBoard(supabase.rpc('sales_daily_board',{org,focus:scoped})):fullBoard())
    // Keep older databases and a schema-cache reload compatible during rollout.
    if(live&&deferHistory&&result.error?.code==='PGRST202')result=await fullBoard()
   }catch{result={error:{message:'Network unavailable'}}}
   reading=false
   const {data,error}=result
   if(!live)return
   if(error||!data){
    const timeout=error?.code==='57014'||/timeout/i.test(error?.message||'')
    const temporary=timeout||/fetch|network/i.test(error?.message||'')
    if(!temporary)setBoard(null)
    const message=timeout?'Queue is taking longer than usual.':temporary?'Could not reach Sales.':'Unable to load this queue. Check Sales access.'
    if(temporary&&recover&&!document.hidden){
     setReadError(message+' Retrying automatically…')
     // Retry only the read. Save & Next must never replay the action.
     backoff=setTimeout(()=>read(false),3000+Math.floor(Math.random()*2000))
     return
    }
    setAdvancing(false)
    setReadError(message)
    if(advanceFrom.current){advanceFrom.current=null;setSaved('Saved · refresh the queue to continue.')}
   }else{
    setAdvancing(false)
    setReadError('')
    setBoard(data)
    const target=advanceFrom.current?.id,filters=advanceFrom.current?.selection
    if(target){
     advanceFrom.current=null
     const at=Date.now()
     const next=scoped?nextInList(data,filters,at,actor,manager,target):manager?nextContact(data.rows,target,at,actor,true):
      agentDay(queueItems(data.rows,at,actor,false),at,actor,target)[0]
     if(next&&onOpen)onOpen(next)
     else setSaved('Saved · no other work in this queue.')
    }
   }
   tick(Date.now())
  }
  read()
  const timer=setInterval(()=>{if(!document.hidden&&!savingNow.current)read()},60000)
  return ()=>{live=false;controller.abort();clearInterval(timer);clearTimeout(backoff)}
 },[org,actor,revision,retryRead,scoped,deferHistory])
 async function run(target,p,advance){
  if(savingNow.current||busy||advanceFrom.current)return false
  savingNow.current=true
  setBusy(true);cache.error='';setError('');setSaved('')
  try{
   const key=receiptKey(actor,target,p)
   const slot='sales:retry:'+actor+':'+target
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).join('-')
   let prior
   try{prior=JSON.parse(window.sessionStorage.getItem(slot))}catch{prior=null}
   if(pending.current?.key!==key)pending.current={key,id:prior?.hash===hash?prior.id:crypto.randomUUID()}
   cache.pending=pending.current
   if(p.checkedSlot&&prior?.hash!==hash){
    const availability=await invoke(org,'slots')
    if(availability.closer!==p.owner||!availability.slots.includes(p.due)||Date.parse(p.end)-Date.parse(p.due)!==1800000)throw Error('Availability changed. Select a new time.')
   }
   try{window.sessionStorage.setItem(slot,JSON.stringify({hash,id:pending.current.id}))}catch{/* in-memory retry remains available */}
   const {error}=await supabase.rpc('sales_work_action',{target,request_id:pending.current.id,p})
   if(error?.code==='57014')throw Error('Save timed out. Your draft is here. Retry unchanged to reuse the same save request.')
   if(error)throw error
   try{window.sessionStorage.removeItem(slot)}catch{/* storage unavailable */}
   cache.pending=null;pending.current=null;setSaved(p.op==='book'?'Meeting requested · awaiting closer acceptance.':p.op==='log'&&p.due?'Activity and follow-up saved.':'Saved');advanceFrom.current=advance&&onOpen?{id:target,selection}:null
   setAdvancing(!!advanceFrom.current)
   onChange()
   return true
  }catch(e){cache.error=e.message;setError(e.message);return false}finally{savingNow.current=false;setBusy(false)}
 }
 const retryButton=(readError||error)&&<button type="button" onClick={()=>{if(!readError)setError('');setReadError('');retry(n=>n+1)}}>Refresh queue</button>
 if(!board)return <p role="status">{readError||error||'Loading Sales work…'} {retryButton}</p>
 const rows=scoped?groupsFor(board,now,actor,manager):queueItems(board.rows,now,actor,manager),row=rows.find(r=>r.id===contact?.id)
 const notices=<>{error&&<p role="alert">{error} {!readError&&retryButton}</p>}{readError&&<p role="alert">{readError} {retryButton}</p>}{saved&&<p role="status">{saved}</p>}</>
 const ready=manager?eligibleCalls(rows,now,actor):agentDay(rows,now,actor)
 const renderFocus=(editor,children)=><SalesFocus {...{workspace:{...workspace,relationships:<CustomerRelationships day key={org+actor} {...{org,manager,revision}}/>},org,actor,board,manager,now,contact,onOpen,onChange,editor,notices,busy:busy||advancing}}>{children}</SalesFocus>
 const editor=contact&&<div className="sw sw-call">{!scoped&&notices}{row?<Editor key={row.id} {...{org,row,board,manager,actor,busy:busy||advancing,run,cache,revision,onChange}} count={ready.filter(r=>r.id!==row.id).length}/>:<p>Contact unavailable. Refresh your contacts.</p>}</div>
 if(contact)return scoped?renderFocus(editor):editor
 if(manager&&board.review_access&&reviewing)return <section className="sw so-pool"><div><button onClick={()=>showPool(false)}>← Back to overview</button></div>
  <SalesProspects key={org} org={org} ownerMode onChange={onChange}/></section>
 const names=new Map([...board.agents||[],...board.closers||[]].map(a=>[a.id,a.label]))
 const filters={'All':()=>true,'Open tasks':r=>r.tasks.length,'Overdue':r=>r.tasks.some(t=>Date.parse(t.due_at)<now&&!needsReview(r,t)),'Promises':r=>r.tasks.some(t=>t.category==='promise'),'Meetings':r=>r.meetings.length||r.tasks.some(t=>t.category==='appointment'),'Replies':r=>r.reply,'First touch':r=>!r.last_touch,'Waiting':r=>r.waiting.length,'No action':r=>r.last_touch&&!r.task&&!r.waiting.length,'Research':r=>!r.details.brief&&!r.details.company_source_url,'Review':r=>r.tasks.some(t=>needsReview(r,t))||r.priority===6||r.tasks.some(t=>t.category==='declined')||manager&&!names.has(r.owner_id)}
 const focus=!tasksOnly&&!manager
 const visible=(focus&&filter==='My priorities'?ready:rows).filter(r=>(filter==='My priorities'||filters[filter](r))&&matches(r,q))
 const attention=manager?exceptions(rows,now):[]
 const meetings=rows.flatMap(r=>r.meetings.map(m=>({...m,row:r}))).sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts))
 if(lifecycleOnly)return <>{notices}<SalesLifecycle {...{board,rows,now,actor,manager,onOpen,onCalendar,onDeal}} refresh={()=>retry(n=>n+1)}/></>
 if(calendar)return <section className="sales-desk-card sw">{notices}<Calendar {...{org,actor,manager,rows,meetings,onOpen,onChange,now}} back={()=>onCalendar?onCalendar(false):viewCalendar(false)}/></section>
 const overview=<section className="sales-desk-card sw">{!scoped&&notices}{manager&&workspace?.brief}
 {!scoped&&<CustomerRelationships day key={org+actor} {...{org,manager,revision}}/>}
 {!tasksOnly&&<WorkshopDay {...{rows,ready,manager,meetings,board,onOpen,now,actor}} openCalendar={()=>onCalendar?onCalendar(true):viewCalendar(true)}/>}
 {manager&&!tasksOnly&&<details className="spd" open={attention.length>0}><summary>Review inbox · {attention.length}</summary>
  <small>Check later activity before escalating a due task. Opening an item leaves it active.</small>
  <div className="spd-list">{attention.slice(0,reviewLimit).map(item=><button key={item.id} onClick={()=>onOpen(item.row)}>
   <b>{item.type} · {item.row.name}</b><span>{item.title||item.row.reply_channel} · {item.minutes==null?display(item.time):item.minutes+' min waiting'}</span></button>)}</div>
  {attention.length>reviewLimit&&<button onClick={()=>showReviews(n=>n+20)}>Show more to review · {attention.length-reviewLimit} remaining</button>}
  {board.reply_metrics&&<p>Verified email replies · {board.reply_metrics.replied}{board.reply_metrics.average_minutes!=null?' · Average '+board.reply_metrics.average_minutes+' min':''}</p>}
 </details>}
 {manager&&!tasksOnly&&<VoiceOwner key={org} org={org}/>}
 {manager&&!tasksOnly&&<details><summary>Team performance, revenue &amp; lead operations</summary><TeamOverview board={board} now={now} onLeads={onLeads||(()=>showPool(true))}/></details>}
 {manager&&!tasksOnly&&board.review_access&&<button onClick={onLeads||(()=>showPool(true))}>Lead operations · {board.stock?.review||0} to review →</button>}
 <h2>{manager?'Team work queue':'My work queue'}</h2>
 {board.alerts?.length>0&&<details open><summary>Unread reminders · {board.alerts.length}</summary>
 {board.alerts.map(a=>{
 const id=a.action_url?.split('record=')[1],r=rows.find(x=>x.id===id),deal=board.deals?.find(x=>x.id===id)
 return <div key={a.id} className="sw-line"><b>{a.title}</b><span>{a.body}</span><span>{r?<button onClick={()=>onOpen(r)}>{r.name}</button>:deal&&onDeal&&<button onClick={()=>onDeal(id)}>{deal.name}</button>}
 <button onClick={async()=>{const {error}=await supabase.rpc('sales_read_notice',{notice:a.id});if(error)setError(error.message);else onChange()}}>Mark read</button></span></div>})}</details>}
 {meetings.filter(m=>['pending','accepted'].includes(m.state)).map(m=><button key={m.id} onClick={()=>onOpen(m.row)}>{meetingLabel(m)} · {m.row.name} · {names.get(m.closer)} · {display(m.starts)}</button>)}
 {focus?<div className="sw-tabs">
  <button aria-pressed={filter==='My priorities'} onClick={()=>{select('My priorities');more(25)}}>My priorities · {ready.length}</button>
  <button aria-pressed={filter==='All'} onClick={()=>{select('All');more(25)}}>All contacts · {rows.length}</button>
  <select aria-label="Filter work" value={filter in filters&&filter!=='All'?filter:''} onChange={e=>{select(e.target.value||'My priorities');more(25)}}>
   <option value="">More filters</option>
   {Object.entries(filters).filter(([k])=>k!=='All').map(([k,test])=><option key={k} value={k}>{k} · {rows.filter(test).length}</option>)}
  </select>
 </div>: <div className="sw-tabs">{Object.entries(filters).map(([k,test])=><button key={k} aria-pressed={filter===k} onClick={()=>{select(k);more(25)}}>{k} {rows.filter(test).length}</button>)}</div>}
 <input type="search" value={q} aria-label="Search work" placeholder="Search this list" onChange={e=>search(e.target.value)}/>
 <p>{visible.length} contacts · {Intl.DateTimeFormat().resolvedOptions().timeZone} · Updated {new Date(now).toLocaleTimeString()}</p>
 {!visible.length&&<p>{q?'No matches in this list.':filter==='My priorities'?'No priorities right now. Check your calendar or open All contacts.':'No contacts in this view.'}</p>}
 {visible.slice(0,limit).map(r=><button className="sw-line" key={r.id} onClick={()=>onOpen(r)}>
 <span><b>{r.name}</b><small>{r.details.company_name} · {r.owner_id===actor?'Me':names.get(r.owner_id)||'Check ownership'}</small></span>
 <span>{r.reason||r.label}{!manager&&!r.reason&&<small>{sourced(r)?'Sourced brief':'Verify facts before pitching'}</small>}{r.reply&&<small>{r.reply_channel} reply · {display(r.reply)}</small>}{r.task&&<small>{r.task.category} {r.task.category==='appointment'?'· Verify booking':''} {r.tasks.length>1?' · +'+(r.tasks.length-1):''}</small>}</span>
 <span>{r.due<now&&<strong>{needsReview(r)?'Check history ':'Overdue '}</strong>}{r.task&&<Time value={r.task.due_at} zone={r.details.prospect_zone}/>}</span></button>)}
 {visible.length>limit&&<button onClick={()=>more(limit+25)}>Show more</button>}
 {manager&&<>
 {board.intelligence&&<details><summary>Research coverage and spending</summary><ResearchOverview board={board}/></details>}
 <details><summary>Conversion by source · unique contacts</summary>
 {sourceTotals(board.funnel).map(f=><p key={f.source}><b>{f.source} · {f.contacts}</b> — assigned {f.assigned} · prepared {f.prepared} · interested {f.interested} · attempted {f.attempted} · connected {f.connected} · accepted {f.accepted} · confirmed {f.confirmed} · held {f.held} · qualified {f.qualified} · won {f.won} · delivery accepted {f.delivery}</p>)}
 <small>Connected requires a completed outbound call with recorded duration. Wins include opportunities linked to discovery.</small></details>
 <details><summary>Deal follow-up · {board.deals?.length||0}</summary>
 {board.deals?.map(d=><p key={d.id}>{d.name} · {d.milestone||d.stage} · {d.state==='won'?d.accepted?'Delivery accepted':d.handed?'Awaiting delivery acceptance':d.review_requested?'Delivery approval requested':'Review Workshop handoff':d.state==='open'?d.due?(Date.parse(d.due)<now?'Overdue · ':'')+display(d.due):'Missing next action':'Closed'} {onDeal&&<button onClick={()=>onDeal(d.id)}>Open deal</button>}</p>)}</details>
 <details open={historyOpen} onToggle={event=>setHistoryOpen(event.currentTarget.open)}>
 <summary>Past CallHippo activity{historyOpen&&!board.history_deferred&&` · ${board.calls?.reduce((a,b)=>a+b.total,0)||0} unlinked events`}</summary>
 {historyOpen&&board.history_deferred&&<p role="status">{readError?'Refresh queue to retry history.':'Loading call history…'}</p>}
 {board.calls?.map(c=><p key={c.outcome}>{(c.outcome||'Unknown').replaceAll('_',' ')} · {c.total} · {c.aged} older than 1h · Latest {display(c.latest)}</p>)}
 {board.exceptions?.map(c=><details key={c.call_sid}><summary>{display(c.received_at)} · {c.direction} {c.status} · {c.outcome} · {c.evidence?'Reviewed':'Open'}</summary>
 <p>Provider ID · {c.call_sid}</p><p>{c.evidence||'Unassigned'} · {c.bound?'Attempt linked':'No verified attempt binding'}</p>
 <form onSubmit={async e=>{e.preventDefault();const form=e.currentTarget;setBusy(true)
 try{const {error}=await supabase.rpc('sales_review_receipt',{org,sid:c.call_sid,reason:new FormData(form).get('reason'),replay:e.nativeEvent.submitter.value==='retry'});if(error)throw error;form.reset();onChange()}catch(e){setError(e.message)}finally{setBusy(false)}}}>
 <label>Review evidence<input required minLength={5} maxLength={1000} name="reason"/></label>
 <button disabled={busy}>Keep unassigned</button>{c.bound&&<button disabled={busy} value="retry">Reconcile verified event</button>}</form></details>)}
 </details>
 <p>Prospect pool · {Object.entries(board.stock||{}).map(([k,n])=>k+' '+n).join(' · ')||'Empty'}</p>
 </>}
 </section>
 return scoped?renderFocus(null,<details className="sf-overview" open={manager||!!board.alerts?.length}><summary>{manager?'Team overview & review inbox':'Daily summary & reminders'}</summary>{overview}</details>):overview
}


function MeetingPrep({row,meeting}){
 const b=prepareBrief(row)
 const sources=[...new Set([b.url,...b.checks.map(x=>x.url)].filter(Boolean))]
 return <details open className="cb-meeting-prep"><summary>Discovery meeting brief</summary>
 {meetingBrief(row,meeting,b).map((line,i)=><p key={i}>{line}</p>)}
 {sources.slice(0,4).map((url,i)=><a key={url} href={url} rel="noreferrer" target="_blank">Source {i+1} ↗ </a>)}
 </details>
}
function sourced(row){
 if(row.blocker||row.declined||row.intel?.report?.refresh_failed)return false
 const b=prepareBrief(row)
 return !!(b.quote&&b.url)
}
function ResearchOverview({board}){
 const r=board.intelligence
 const rows=board.rows||[]
 return <section className="sales-desk-card" aria-label="Research coverage">
 <h3>Lead research · {r.total-r.pending} of {r.total} checked</h3>
 <p><b>{board.stock?.review||0} awaiting manager approval</b> · {board.stock?.ready||0} approved · {board.stock?.hold||0} on hold. Review evidence in Lead operations.</p>
 <p>Assigned contacts · {rows.filter(sourced).length} with sourced talking points · {rows.filter(x=>!x.details?.company_website&&!x.details?.website&&!x.intel?.report?.site).length} without a website on file</p>
 <p>Funded batch · {r.matched} website matches · {r.ready} sourced briefs · {r.ai} AI suggestions · {r.verified} positive email checks</p>
 <p>{r.pending} pending · {r.review} need review · {r.missing} missing a source · {r.blocked} ineligible · {r.failed} failed</p>
 <details><summary>Budget and agent coverage</summary>
 <p>AI cost including reservations · ${(r.ai_micro/1e6).toFixed(4)} of ${r.ai_limit/1e6} · {r.ai_unsettled} unsettled</p>
 <p>Hunter credits reserved · {r.hunter||0} of {r.hunter_limit}. Actual charges may be lower.</p>
 {board.agents?.map(a=>{
  const list=rows.filter(t=>t.owner_id===a.id)
  return <p key={a.id}><b>{a.label}</b> · {list.length} assigned · {list.filter(t=>t.details?.phone&&!t.blocker&&!t.declined).length} with unrestricted phone · {list.filter(sourced).length} with sourced brief</p>
 })}
 <p>Calls · {r.recordings} linked recordings · {r.recaps} saved summaries</p>
 </details></section>
}

function TeamOverview({board,now,onLeads}){
 const {total:t,agents,money,incomplete}=teamSummary(board,now)
 const format=n=>(n/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})
 const r=board.intelligence,stock=board.stock||{}
 return <section className="so-overview" aria-label="Sales overview">
 <div className="so-head"><div><small>Active contacts · all time</small><h2>Team performance</h2></div>
 {board.review_access&&<button type="button" className="so-primary" onClick={onLeads}>Lead operations · {stock.review||0} to review →</button>}</div>
 <div className="so-metrics">{[
 ['Contact call logs',t.calls,t.connected+' provider-confirmed connections'],
 ['Interested',t.interested,'Unique contacts'],
 ['Meetings booked',t.booked,t.held+' held · '+t.pending+' pending acceptance'],
 ['Win rate',t.winRate,t.won+' won / '+t.decided+' decided']
 ].map(([label,value,detail])=><div key={label}><span>{label}</span><b>{value}</b><small>{detail}</small></div>)}</div>
 <div className="so-finance">
 <div><h3>Pipeline &amp; won revenue</h3>
 {money.map(g=><p key={g.currency}><b>{g.currency}</b> · {format(g.open)} open · {format(g.won)} won</p>)}
 {!money.length&&<small>No priced open or won deals</small>}
 {!!incomplete&&<small>{incomplete} missing a valid amount or currency</small>}</div>
 <div><h3>Lead inventory</h3><p>{t.ready} ready to call · {stock.ready||0} approved · {stock.hold||0} held</p>
 {r&&<small>Batch AI ${(r.ai_micro/1e6).toFixed(2)} / ${r.ai_limit/1e6} · Hunter {r.hunter||0} / {r.hunter_limit} credits reserved</small>}</div></div>
 <div className="so-table" role="region" tabIndex={0} aria-label="Agent performance"><table>
 <thead><tr>{['Agent','Assigned','Ready','Due tasks','Calls','Connected','Interested','Booked','Held','Won'].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{agents.map(a=><tr key={a.id}><th>{a.label}</th>{['assigned','ready','due','calls','connected','interested','booked','held','won'].map(k=><td key={k}>{a[k]}</td>)}</tr>)}</tbody></table></div>
 <details><summary>How these figures work</summary><small>Active contacts only. Outbound calls include manual logs. Connections require a completed provider call with positive duration. Interested counts distinct contacts per caller. Bookings count accepted, uncancelled requests by booking agent. Wins use the deal owner and recorded deal value. Won value is not a payment receipt.</small></details>
 </section>
}

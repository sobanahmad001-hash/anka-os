import {useEffect,useRef,useState} from 'react'
import {invoke} from '../data/salesCalendar.js'
import {localTime,meetingLabel} from '../data/salesWork'
import './salesCalendar.css'

function stamp(time,zone){
 try{return new Date(time).toLocaleString('en-US',{timeZone:zone||undefined,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}
 catch{return 'Check time zone'}
}
function Pair({time,zone}){
 return <span className="sc-pair"><b>{stamp(time,zone)}</b><small>{stamp(time,'Asia/Karachi')}</small></span>
}
function useStatus(org){
 const [status,set]=useState(null)
 useEffect(()=>{let active=true;invoke(org,'status').then(v=>{if(active)set(v)}).catch(e=>{if(active)set({error:e.message})});return()=>{active=false}},[org])
 return [status,set]
}
function Connection({org,status,set}){
 const [message,show]=useState(''),[busy,wait]=useState(false)
 const reason=new URLSearchParams(globalThis.location?.search).get('calendar')
 async function command(op,params){
  wait(true);show('')
  try{
   const response=await invoke(org,op,params)
   if(op==='start'){location.assign(response.url);return}
   set(await invoke(org,'status'));show(op==='disconnect'?'Disconnected. Existing Google events remain on the calendar.':'Calendar settings saved.')
  }catch(e){show(e.message)}finally{wait(false)}
 }
 if(!status)return <small>Checking organizer…</small>
 if(!status.admin)return <small>{status.error||(status.enabled?'Google Calendar · bookable slots available':'Scheduling through Anka · Google invitations paused')}</small>
 return <details className="sc-box" open={!!reason||undefined}>
 <summary>Calendar settings · {status.enabled?'Booking enabled':status.connected?'Connected, sending paused':'Connect Google'}</summary>
 <p>Organizer · info@ankasphere.com. Your Hostinger mailbox stays separate.</p>
 {reason&&<p role="status">{{connected:'Google connected. Verify the host before enabling booking.',account:'Choose the verified info@ankasphere.com Google account.',permissions:'Allow Calendar access and offline use.',meet:'Check Google Calendar API access and Meet support.',retry:'Authorization expired or cancelled. Try again.'}[reason]}</p>}
 {!status.connected||status.mine?<button disabled={busy} onClick={()=>command('start')}>{status.connected?'Reconnect':'Connect Google Calendar & Meet'}</button>:<p>The connected closer manages this calendar.</p>}
 {status.mine&&<form key={String(status.enabled)} onSubmit={e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget))
  command('settings',{...data,enabled:e.nativeEvent.submitter.value==='enable',verified:data.verified==='on'})
 }}>
 <label>Weekday booking time zone<input name="zone" required defaultValue={status.zone}/></label>
 <div className="sc-actions"><label>From hour<input name="first" type="number" min="0" max="23" required defaultValue={status.first}/></label>
 <label>Until hour<input name="last" type="number" min="1" max="24" required defaultValue={status.last}/></label></div>
 <label>Additional free/busy calendar if you schedule elsewhere<input name="availability" type="email" defaultValue={status.availability||''} placeholder="Share availability with the organizer first"/></label>
 <p>Use an internal guest in Google Calendar first. Confirm the invite arrives, you can admit the guest in Meet, and your calendar shows the correct time. Anka checks availability for both calendars.</p>
 <label><input type="checkbox" name="verified"/> I verified hosting and my availability</label>
 <div className="sc-actions"><button disabled={busy} value="enable">Check availability & enable</button>
 <button value="pause" disabled={busy}>Pause invitations</button>
 <button type="button" disabled={busy} onClick={()=>{if(confirm('Remove the stored Google connection? Existing events stay in Google.'))command('disconnect')}}>Disconnect</button></div></form>}
 {message&&<p role="status">{message}</p>}</details>
}
function Slots({org,zone,pick}){
 const [times,set]=useState([]),[limit,more]=useState(8),[note,show]=useState(''),[loading,wait]=useState(false)
 async function load(){
  wait(true);show('');set([])
  try{const r=await invoke(org,'slots');set(r.slots);if(!r.slots.length)show('No openings during the next two weeks.')}
  catch(e){show(e.message)}finally{wait(false)}
 }
 return <div className="sc-slots"><button type="button" disabled={loading||!zone||stamp(Date.now(),zone)==='Check time zone'} onClick={load}>{loading?'Checking availability…':'Find available times'}</button>
 {!zone&&<small>Enter the prospect’s time zone first.</small>}
 {times.length>0&&<><small>30 minutes · Prospect time above Pakistan time</small><div className="sc-times">{times.slice(0,limit).map(t=><button key={t} type="button" onClick={()=>{pick(t);set([])}}><Pair time={t} zone={zone}/></button>)}</div>{limit<times.length&&<button type="button" onClick={()=>more(limit+12)}>More times</button>}</>}
 {note&&<p role="status">{note}</p>}</div>
}
export function BookingTimes({org,update,zone,start}){
 const [status]=useStatus(org)
 if(!status?.enabled)return <small>{status?.error||'Manual request · Google booking unavailable'} · Confirm the time with the closer.</small>
 return <div className="sc-box"><Slots org={org} zone={zone} pick={t=>update({meeting_owner:status.closer,meeting_due:localTime(t),meeting_end:localTime(Date.parse(t)+1800000),meeting_invite:'pending',meeting_link:'',checkedSlot:t})}/>
 {start&&<Pair time={start} zone={zone}/>}<small>Request a 15-minute hold. The closer reviews before sending.</small></div>
}

function delegated(status,m){
 return !!m.business_pipeline&&status?.closer===m.closer&&status?.delegated?.includes(m.business_pipeline)
}

export function GoogleMeeting({org,m,row,actor,onChange}){
 const [status]=useStatus(org)
 const [busy,wait]=useState(false),[message,show]=useState(''),[move,choose]=useState(null)
 const closer=actor===m.closer
 const emails=[...new Set([row.details.email,row.details.public_email,row.details.verified_email].filter(v=>typeof v==='string'&&v.includes('@')))]
 async function run(op,params={}){
  if(busy)return
  wait(true);show('')
  try{await invoke(org,op,{meeting:m.id,revision:m.revision,...params});show(op==='sync'?'Checked Google Calendar.':'Meeting updated.');choose(null)}
  catch(e){show(e.message)}finally{onChange();wait(false)}
 }
 const sending=m.calendar_state==='sending'
 const linked=!!m.calendar_state
 const host=closer&&status?.mine&&status.closer===m.closer
 const delegate=!host&&delegated(status,m)
 const allowed=host||delegate
 const expired=m.hold_until&&Date.parse(m.hold_until)<=Date.now()
 const past=Date.parse(m.starts)<=Date.now()
 return <aside className="sc-box">
 <Pair time={m.starts} zone={m.zone}/>
 {m.hold_until&&!sending&&m.state==='pending'&&<small>{expired?'Hold released · Request saved. '+(past?'Choose another time on the contact.':'Availability will be checked again.'):('Provisional until '+stamp(m.hold_until)+' · No automatic invitation.')}</small>}
 {delegate&&<small>On behalf of the organizer · {status.enabled?'Approve a 30-minute slot after checking the guest.':'Sending paused by owner'}</small>}
 {linked&&<p>Google Calendar · {meetingLabel(m)} · {m.guest_email}</p>}
 {!linked&&!past&&m.state==='pending'&&allowed&&status.enabled&&m.invite==='pending'&&
 (!emails.length||row.email_stop||row.declined?<p>Confirm a permitted email on the contact before inviting.</p>:
 <form onSubmit={e=>{e.preventDefault();run('invite',{guest:new FormData(e.currentTarget).get('guest')})}}>
 <label>Guest<select required name="guest">{emails.map(v=><option key={v}>{v}</option>)}</select></label>
 <p>From info@ankasphere.com · Discovery with Anka Sphere</p>
 <p>Review your business priorities and agree next steps.</p>
 <small>Includes a unique Meet link. Sales notes remain private.</small>
 <button disabled={busy}>{delegate?'Approve & send invite':'Accept & send invite'}</button></form>)}
 {host&&linked&&<div className="sc-actions">
 {sending?<button disabled={busy} onClick={()=>run(m.change_start?'move':'invite',{start:m.change_start})}>Retry same update</button>:<>
 <button disabled={busy} onClick={()=>run('sync')}>Check RSVP</button>
 {status.enabled&&<Slots org={org} zone={m.zone} pick={choose}/>}
 {move&&<><Pair time={move} zone={m.zone}/><button disabled={busy} onClick={()=>run('move',{start:move})}>Reschedule & notify guest</button></>}</>}
 <button disabled={busy} onClick={()=>{if(confirm('Cancel this Google event and notify the invited guest?'))run('cancel')}}>Cancel Google event</button></div>}
 {delegate&&linked&&status.enabled&&<div className="sc-actions">
  {!sending?<button disabled={busy} onClick={()=>run('sync')}>Check RSVP</button>:m.state==='pending'&&!m.change_start?<button disabled={busy} onClick={()=>run('invite',{guest:m.guest_email})}>Retry same invitation</button>:<small>Organizer update in progress</small>}
 </div>}
 {linked&&!allowed&&<small>The connected closer manages updates.</small>}
 {message&&<p role="status">{message}</p>}
 {closer&&m.state==='accepted'&&<details><summary>Private discovery brief</summary><p>{m.problem} · {m.answer}</p><ol><li>Confirm the goal and decision maker.</li><li>Verify the issue together and agree scope, budget and timing.</li><li>Agree a next action, owner and date.</li></ol><p>{m.next_step}</p></details>}
 </aside>
}

function dayKey(d){return localTime(d).slice(0,10)}
export default function Calendar({org,actor,manager,rows,meetings,onOpen,onChange,back,now}){
 const [status,set]=useStatus(org),[date,pick]=useState(dayKey(now)),[reminders,toggle]=useState(!manager)
 const [warning,warn]=useState(''),last=useRef(0)
 const base=new Date(date+'T12:00')
 function day(n){const d=new Date(base);d.setDate(d.getDate()+n);return dayKey(d)}
 const active=meetings.filter(m=>['accepted','pending'].includes(m.state))
 const tasks=rows.flatMap(r=>r.tasks.map(t=>({id:t.id,starts:t.due_at,row:r,title:t.title})))
 const schedule=[...active,...(reminders?tasks:[])].sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts))
 const pending=active.filter(m=>m.state==='pending'||m.calendar_state==='declined'||Date.parse(m.ends)<now)
 const upcoming=active.filter(m=>m.state==='accepted'&&Date.parse(m.ends)>=now)
 const [selected,select]=useState('')
 const target=active.find(m=>m.id===selected)||pending[0]||upcoming[0]||active.at(-1)
 useEffect(()=>{
  if(!(status?.mine||status?.enabled&&status?.delegated?.length)||document.hidden||Date.now()-last.current<55000)return
  const events=active.filter(m=>(status.mine?m.closer===actor:delegated(status,m))&&m.calendar_state&&m.calendar_state!=='sending')
  if(!events.length)return
  last.current=Date.now()
  const start=Math.floor(Date.now()/60000)%events.length
  const batch=events.slice(start).concat(events.slice(0,start)).slice(0,3)
  Promise.allSettled(batch.map(m=>invoke(org,'sync',{meeting:m.id,revision:m.revision}))).then(results=>{
   warn(results.some(v=>v.status==='rejected')?'Calendar sync incomplete. Open the meeting and check RSVP.':'')
   if(results.some(v=>v.status==='fulfilled'&&!v.value.unchanged))onChange()
  })
 },[now,status,actor,onChange,org,active])
 return <section className="sc-work">
 <div className="sc-head"><div><small>{manager?'Manager':'Agent'} Workshop</small><h2>{manager?'Team calendar':'My calendar'}</h2></div><button onClick={back}>← My day</button></div>
 <Connection {...{org,status,set}}/>
 {manager&&<section className="sales-desk-card"><strong>Meeting approvals · {pending.length} to check</strong>
 {status&&!status.error&&!status.enabled&&<p>Google Meet invitations are {status.connected?'paused until the organizer verifies hosting and availability':'off until an organizer connects Calendar'}. Check each request before promising a link.</p>}
 <div className="sc-actions">{pending.map(m=><button key={m.id} aria-pressed={target?.id===m.id} onClick={()=>{select(m.id);pick(dayKey(m.starts))}}>{m.row.name} · {m.state==='pending'?Date.parse(m.hold_until)<=now?'Recheck time':'Request':m.calendar_state==='declined'?'Declined':'Log outcome'} · {stamp(m.starts)}</button>)}</div></section>}
 {warning&&<p role="alert">{warning}</p>}
 <div className="sc-actions"><button onClick={()=>pick(day(-3))}>← 3 days</button><button onClick={()=>pick(dayKey(now))}>Today</button><input aria-label="Starting date" type="date" value={date} onChange={e=>{if(e.target.value)pick(e.target.value)}}/><button onClick={()=>pick(day(3))}>3 days →</button>
 <label><input type="checkbox" checked={reminders} onChange={e=>toggle(e.target.checked)}/> {manager?'Team':'My'} reminders</label></div>
 <small>{Intl.DateTimeFormat().resolvedOptions().timeZone} · Callbacks stay inside Anka. Open a meeting for guest time and Pakistan time.</small>
 <div className="sc-plan"><div className="sc-days">{[0,1,2].map(n=>{
 const list=schedule.filter(e=>e.starts&&dayKey(e.starts)===day(n))
 return <div key={n}><h3>{new Date(day(n)+'T12:00').toLocaleDateString(undefined,{month:'short',weekday:'short',day:'numeric'})}</h3>
 {!list.length&&<small>No scheduled work</small>}
 {list.map(e=><button type="button" className={e.title?'sc-task':e.state==='pending'?'sc-pending':''} key={e.id} onClick={()=>e.title?onOpen(e.row):select(e.id)}>
 <time>{new Date(e.starts).toLocaleTimeString(undefined,{timeStyle:'short'})}</time><b>{e.row.name}</b><small>{e.title||meetingLabel(e)}</small></button>)}</div>
 })}</div><div className="sc-stack">
 {target?<section className="sc-box"><small>{meetingLabel(target)}</small><h3>{target.row.name}</h3><p>{target.problem}</p>
 <GoogleMeeting key={target.id} m={target} row={target.row} {...{org,actor,onChange}}/>
 {target.link&&/^https:\/\//.test(target.link)&&<a href={target.link} target="_blank" rel="noreferrer">Join meeting ↗</a>}
 <button onClick={()=>onOpen(target.row)}>Open contact & record outcome →</button></section>:<p>No active meetings. Select Meeting requested on a contact to begin.</p>}
 </div></div>
 <h3>All active meetings · {active.length}</h3>
 {active.map(m=><button key={m.id} className="sc-list" onClick={()=>{select(m.id);pick(dayKey(m.starts))}}>{stamp(m.starts)} · {m.row.name} · {meetingLabel(m)}</button>)}
 </section>
}
export function WorkshopDay({rows,ready,manager,meetings,board,onOpen,openCalendar,now,actor}){
 const due=rows.filter(r=>r.due<=now)
 const requests=meetings.filter(m=>m.state==='pending'&&(manager||m.booked_by===actor))
 const review=meetings.filter(m=>m.state==='accepted'&&(m.calendar_state==='declined'||Date.parse(m.ends)<now))
 const next=manager?requests[0]?.row||review[0]?.row||due[0]:ready[0]
 const promises=ready.filter(r=>r.rank===0).length
 const replies=ready.filter(r=>r.reply).length
 const linked=board.calls?.reduce((v,r)=>v+r.total,0)||0
 return <section className="sc-work">
 <div className="sc-head"><div><small>{manager?'Manager Workshop':'Agent Workshop'}</small><h2>{manager?'Decisions for today':'My day'}</h2></div>
 <button type="button" onClick={openCalendar}>{manager?'Team calendar':'My calendar'} · {requests.length} pending →</button></div>
 <div className="sc-day"><div className="sc-hero">
 <small>{manager?(requests.length?'Review meeting':review.length?'Check meeting outcome':'Review follow-ups'):next?.reason||'My priorities'}</small>
 <h3>{next?.details.company_name||next?.name||'Nothing due here'}</h3>
 {next&&<><p>{next.name} · {manager&&requests.length?stamp(requests[0].starts):manager?next.label:next.reason==='Reply waiting'?'Check the conversation':next.task?.title||'Review contact details'}</p>
 <button onClick={()=>manager&&(requests.length||review.length)?openCalendar():onOpen(next)}>{manager?'Review →':'Open contact →'}</button></>}</div>
 <div className="sc-box"><h3>{manager?'Needs attention':'Up next'}</h3>
 <p>Contacts due <b>{due.length}</b> · Pending meetings <b>{requests.length}</b></p>
 {manager?<><p>{meetings.filter(m=>meetingLabel(m)==='Prospect confirmed').length} confirmed · {meetings.filter(m=>m.state==='held').length} held · {meetings.filter(m=>m.deal).length} qualified</p><p>{board.stock?.review||0} leads awaiting approval · {review.length} meetings to follow up</p>
 {!!linked&&<small>{linked} unlinked CallHippo events. Check attribution before comparing agents.</small>}</>:<>
 <p>Promises due <b>{promises}</b> · Replies waiting <b>{replies}</b></p>
 {ready.slice(1,3).map(r=><button className="sc-list" key={r.id} onClick={()=>onOpen(r)}>{r.name} · {r.reason}</button>)}</>}
 </div></div>
 </section>
}

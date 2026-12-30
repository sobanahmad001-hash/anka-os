import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {invoke} from '../data/salesCalendar.js'
import {alertText,nextMeeting,pktDate,repeatPlan,weekdays} from '../data/salesTeamMeetings.js'
import './salesTeamMeetings.css'

const stamp=t=>new Date(t).toLocaleString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Karachi'})+' PKT'
const toggle=(a,x)=>a.includes(x)?a.filter(i=>i!==x):[...a,x]
async function request(company,cmd,input={}){
 const {data,error}=await supabase.rpc('sales_team_workspace',{company,cmd,input})
 if(error||!data)throw Error(error?.code==='P0001'?error.message:'Cannot load or save team meetings. Refresh and check access.')
 return data
}
function Join({s}){
 return s.state==='active'&&s.link&&<a href={s.link} target="_blank" rel="noreferrer">Join Meet ↗</a>
}
function Create({data,actor,busy,run,close}){
 const [date,setDate]=useState(pktDate(Date.now()+86400000)),[time,setTime]=useState('19:00')
 const [mode,repeat]=useState('Weekdays'),[custom,choose]=useState([1,3,5]),[count,change]=useState('10')
 const [title,name]=useState('Daily sales briefing'),[minutes,duration]=useState('15')
 const [members,select]=useState(data.owner?[]:[actor])
 const [review,show]=useState(false)
 const plan=repeatPlan(date,mode,custom,count)
 const start=date+'T'+time
 const roster=data.roster.filter(r=>members.includes(r.id))
 const valid=plan&&title.trim()&&Date.parse(start+':00+05:00')>Date.now()&&roster.length>0&&roster.length===members.length&&minutes>=5&&minutes<=120
 const all=data.roster.map(x=>x.id)
 return <form onSubmit={e=>{
  e.preventDefault()
  if(!valid)return
  if(!review){show(true);return}
  run('teamCreate',{series:crypto.randomUUID(),title:title.trim(),minutes:Number(minutes),start,days:plan.days,count:plan.count,members},'Team invitations sent.',close)
 }}>
 <h3>{review?'Review invitations':'New team meeting'}</h3>
 {!review?<><label>Meeting name<input required maxLength={100} value={title} onChange={e=>name(e.target.value)}/></label>
 <div className="stm-grid">
 <label>First date<input required type="date" min={pktDate(Date.now())} value={date} onChange={e=>setDate(e.target.value)}/></label>
 <label>Start time · PKT<input type="time" required value={time} onChange={e=>setTime(e.target.value)}/></label>
 <label>Minutes<input type="number" required min="5" max="120" value={minutes} onChange={e=>duration(e.target.value)}/></label>
 <label>Repeat<select value={mode} onChange={e=>repeat(e.target.value)}>{['Once','Daily','Weekdays','Weekly','Custom'].map(x=><option key={x}>{x}</option>)}</select></label>
 {mode!=='Once'&&<label>Meetings (1–60)<input required type="number" min="1" max="60" value={count} onChange={e=>change(e.target.value)}/></label>}
 </div>
 {mode==='Custom'&&<div className="stm-line">{weekdays.map((w,i)=><button key={w} type="button" aria-pressed={custom.includes(i+1)} onClick={()=>choose(toggle(custom,i+1))}>{w}</button>)}</div>}
 <div className="stm-line"><strong>Sales staff · {roster.length} selected</strong>
 <button type="button" onClick={()=>select(all.length===members.length?(data.owner?[]:[actor]):all)}>{all.length===members.length?'Clear selection':'Select whole team'}</button></div>
 {!all.length&&<p>No eligible staff. Check active Sales access first.</p>}
 <div className="stm-people">{data.roster.map(r=><label key={r.id}>
 <input type="checkbox" checked={members.includes(r.id)} disabled={actor===r.id} onChange={()=>select(toggle(members,r.id))}/>
 <span>{r.label}{r.id===actor?' (you)':''}<small>{r.email}</small></span></label>)}</div>
 </>:<><strong>{title}</strong><p>{roster.map(r=>r.email).join(', ')}</p></>}
 {plan?<p>{mode} · {plan.count} meeting{plan.count===1?'':'s'} · {minutes} min at {time} PKT<br/>{date}{plan.count>1?' through '+plan.last:''}{mode==='Custom'?' · '+weekdays.filter((_,i)=>custom.includes(i+1)).join(', '):''}</p>:<p role="alert">Choose 1–60 meetings and a first date on a selected weekday.</p>}
 {start&&Date.parse(start+':00+05:00')<=Date.now()&&<p>Choose a future time.</p>}
 <small>From info@ankasphere.com · One Google Meet link for this series. Anka checks all dates before inviting staff. No client contacts.</small>
 <div className="stm-line">{review&&<button type="button" disabled={busy} onClick={()=>show(false)}>Edit</button>}
 <button className="stm-primary" disabled={busy||!valid} type="submit">{review?'Send team invitations':'Review invitations'}</button>
 <button type="button" onClick={close} disabled={busy}>Discard</button></div>
 </form>
}
function Record({s,at,roster,run,busy,now}){
 const log=s.minutesLog?.find(x=>Date.parse(x.at)===Date.parse(at))
 const people=roster.filter(r=>s.members?.includes(r.id))
 const [marks,mark]=useState(log?.attendance||{}),[notes,write]=useState(log?.notes||'')
 const args={series:s.id,occurrence:at}
 const taskKey=useRef(null)
 const tasks=(s.tasks||[]).filter(x=>Date.parse(x.at)===Date.parse(at))
 if(Date.parse(at)>now)return <small>Attendance and notes open at the start of this meeting.</small>
 return <>
 {s.manage&&s.state==='active'?<>
 <form onSubmit={e=>{e.preventDefault();run('minutes',{...args,revision:log?.revision||0,attendance:marks,notes},'Meeting record saved.')}}>
 <h3>Attendance</h3>
 {s.members.map((id,i)=><label className="stm-mark" key={id}>{people.find(r=>r.id===id)?.label||'Former member '+(i+1)}
 <select value={marks[id]||''} onChange={e=>{const next={...marks};if(e.target.value)next[id]=e.target.value;else delete next[id];mark(next)}}>
 <option value="">Unmarked</option>{['Present','Late','Absent'].map(t=><option key={t}>{t}</option>)}</select></label>)}
 <label>Notes and decisions · shared with participants<textarea rows={3} maxLength={4000} value={notes} onChange={e=>write(e.target.value)}/></label>
 <button disabled={busy}>Save attendance & notes</button></form>
 <form onSubmit={e=>{
 e.preventDefault()
 const form=e.currentTarget
 taskKey.current ||= crypto.randomUUID()
 run('assign',{...args,...Object.fromEntries(new FormData(form)),key:taskKey.current},'Follow-up assigned.',()=>{taskKey.current=null;form.reset()})
 }}>
 <h3>Assign a follow-up</h3>
 <input name="title" aria-label="Follow-up" required maxLength={240} placeholder="Next action"/>
 <div className="stm-grid"><label>Assign to<select name="assigned" required defaultValue=""><option value="">Select participant</option>{people.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
 <label>Due date<input type="date" name="due" required min={pktDate(now)}/></label></div>
 <button disabled={busy}>Assign follow-up</button></form></>:<p>{log?.notes||'No shared notes yet.'}</p>}
 {tasks.map(t=><div className="stm-line" key={t.id}><span>{t.title} · {people.find(r=>r.id===t.assigned)?.label||'Assigned'} · {t.due}</span>
 {t.done?'Done':<button disabled={busy} onClick={()=>run('done',{series:s.id,task:t.id},'Follow-up completed.')}>Mark done</button>}</div>)}
 </>
}
function Series({s,now,data,run,busy}){
 const first=s.starts.find(t=>Date.parse(t)+s.minutes*60000>now)||s.starts.at(-1)
 const [selected,pick]=useState('')
 const at=selected||first
 const active=s.state==='active',draft=s.state==='draft'
 const cancel=()=>{if(confirm('Cancel the entire Google Calendar series and notify any invited staff? Saved notes and follow-ups stay in Sales.'))run('teamCancel',{series:s.id},'Series cancelled.')}
 return <details className="stm-series">
 <summary>{s.title} · {s.starts.length} session{s.starts.length===1?'':'s'}<small>{active?stamp(first):s.state==='cancelled'?'Cancelled':draft?'Draft · check delivery':'Cancellation pending'}</small></summary>
 <div className="stm-line"><span>{s.minutes} min · {s.starts.length>1?'Through '+stamp(s.starts.at(-1)):stamp(first)}</span>{Date.parse(first)+s.minutes*60000>now&&<Join s={s}/>}</div>
 {s.manage&&<small>{s.members.map(id=>data.roster.find(r=>r.id===id)?.label||'Former member').join(', ')}</small>}
 {draft&&s.manage&&data.enabled&&<button onClick={()=>run('teamRetry',{series:s.id},'Invitation delivery confirmed.')} disabled={busy}>Retry same invitation</button>}
 {(active||s.state==='cancelled')&&<><label>Meeting date<select value={at} onChange={e=>pick(e.target.value)}>{s.starts.map(t=><option key={t} value={t}>{stamp(t)}</option>)}</select></label>
 <Record key={at+':'+(s.minutesLog?.find(x=>Date.parse(x.at)===Date.parse(at))?.revision||0)} {...{at,s,run,busy,now}} roster={data.roster}/></>}
 {s.manage&&s.state!=='cancelled'&&<button className="stm-cancel" disabled={busy} onClick={cancel}>{draft?'Cancel draft':s.state==='cancelling'?'Retry cancellation':'Cancel entire series'}</button>}
 </details>
}
export default function SalesTeamMeetings({org,actor,view,openCalendar}){
 const full=view==='calendar',today=view==='today'
 const [data,set]=useState(null),[now,tick]=useState(()=>Date.now()),[creating,create]=useState(false)
 const [busy,wait]=useState(false),[message,say]=useState(''),[reload,refresh]=useState(0)
 const lock=useRef(false)
 useEffect(()=>{
 let live=true
 async function load(){
 try{
 const result=await request(org,full?'list':'day')
 if(live)set(result)
 }catch(e){if(live){set(null);if(full||today)say(e.message)}}
 }
 load()
 const timer=setInterval(()=>{if(!document.hidden){tick(Date.now());if(!full)load()}},60000)
 const wake=()=>{if(!document.hidden){tick(Date.now());if(!full)load()}}
 document.addEventListener('visibilitychange',wake)
 return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',wake)}
 },[org,full,reload,today])
 async function run(cmd,input,success,after){
 if(lock.current)return
 lock.current=true;wait(true);say('')
 try{
 if(cmd.startsWith('team'))await invoke(org,cmd,input)
 else await request(org,cmd,input)
 say(success);after?.()
 }catch(e){say(e.message+' Check the list before retrying.');if(cmd==='teamCreate'&&!/calendar (busy|conflict)/i.test(e.message))create(false)}
 finally{lock.current=false;wait(false);refresh(n=>n+1)}
 }
 const series=data?.series||[]
 const next=nextMeeting(series,now)
 const tasks=series.flatMap(s=>(s.tasks||[]).filter(t=>!t.done&&t.assigned===actor).map(t=>({...t,series:s.id})))
 const soon=next&&Date.parse(next.at)-now<=900000
 if(!full&&!soon&&(view!=='today'||(!next&&!tasks.length&&!message)))return null
 return <section className="stm sales-desk-card" aria-label="Team meetings">
 {full&&<header><div><h2>Team meetings</h2><small>Internal · Pakistan time</small></div>
 <div className="stm-line"><button disabled={busy} onClick={()=>{say('');refresh(n=>n+1)}}>Refresh meetings</button>
 {data?.chair&&data.enabled&&!creating&&<button className="stm-primary" onClick={()=>create(true)}>+ New team meeting</button>}</div></header>}
 {busy&&<p role="status">Updating meeting…</p>}
 {message&&<p role="status">{message}</p>}
 {next&&(full||view==='today'||soon)&&<div className="stm-line stm-next" role="status"><div><small>{alertText(next.at,now)}</small><strong>{next.title}</strong><small>{stamp(next.at)} · {next.minutes} min</small></div><Join s={next}/></div>}
 {view==='today'&&tasks.map(t=><div className="stm-line" key={t.id}><span>{t.title} · Due {t.due}</span><button disabled={busy} onClick={()=>run('done',{series:t.series,task:t.id},'Follow-up completed.')}>Mark done</button></div>)}
 {!full&&<button onClick={openCalendar}>Team calendar →</button>}
 {full&&data&&<>
 {data.chair&&!data.enabled&&<p>Invitations paused. The organizer can enable them in Calendar settings.</p>}
 {creating&&data.enabled&&data.chair&&<Create {...{actor,data,busy,run}} close={()=>create(false)}/>}
 {!series.length&&!creating&&<p>No internal meetings yet.</p>}
 {series.map(s=><Series key={s.id} {...{s,data,run,busy,now}}/>)}
 </>}
 </section>
}

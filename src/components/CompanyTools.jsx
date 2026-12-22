import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {companyRequest} from '../data/companyActions'
import {supabase} from '../lib/supabase'
import './companyTools.css'

function People({info,submit,locked}){
 return <>
 <h3>Recent attendance</h3>
 {info.attendance.map((r,i)=><p key={i}>{r.date} · {r.status}</p>)}
 {!info.attendance.length&&<p>No attendance recorded.</p>}
 <h3>My leave</h3>
 {info.leave.map(r=><p key={r.id}>{r.startDate} – {r.endDate} · {r.status}</p>)}
 <form onSubmit={e=>submit(e,fields=>({op:'apply',command:{...fields,leaveTypeId:Number(fields.leaveTypeId),expectedVersion:0}}))}>
 <label>Leave type<select name="leaveTypeId" required><option value="">Select a type</option>{info.types.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 <label>From<input type="date" required name="startDate"/></label>
 <label>Through<input type="date" required name="endDate"/></label>
 <label>Duration<select name="leaveMode"><option value="full-day">Full day</option><option value="half-day">Half day</option></select></label>
 <label>Private reason<textarea name="reason" maxLength={4000} required/></label>
 <button disabled={locked}>Submit leave request</button></form>
 {!!info.reviews.length&&<h3>Pending leave reviews</h3>}
 {info.reviews.map(r=><form key={r.id} onSubmit={e=>submit(e,f=>({op:f.decision,id:r.id,command:{expectedVersion:r.version,reason:f.reason}}))}>
 <strong>{r.person}</strong><p>{r.startDate} – {r.endDate} · {r.leaveMode}</p><p>{r.reason}</p>
 <label>Decision<select name="decision" required><option value="">Choose</option><option value="approve">Approve</option><option value="reject">Reject</option></select></label>
 <label>Note<textarea required name="reason" maxLength={4000}/></label><button disabled={locked}>Record leave decision</button></form>)}
 </>
}
function Engineering({info,project,choose,detail,home,submit,locked}){
 return <>
 <label>Engineering project<select disabled={locked} value={project} onChange={e=>choose(e.target.value)}>
 <option value="">Select project</option>{info.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 {info.projects.some(p=>p.id===project&&p.owned&&p.status==='active')&&home.routes.filter(r=>r.assigned&&!r.accepted).map(r=>
 <form key={r.deal} onSubmit={e=>submit(e,()=>({op:'accept',deal:r.deal,project}))}>
 <strong>{r.name}</strong><p>{r.brief}</p><button disabled={locked}>Accept kickoff in this project</button></form>)}
 {detail&&<><h3>Project work</h3>
 {detail.tasks.map(t=><p key={t.id}>{t.title} · {t.status}</p>)}
 {!detail.tasks.length&&<p>No tasks in this project.</p>}
 {detail.assignments.map(t=><form key={t.id} onSubmit={e=>submit(e,f=>({op:'decide',assignment:t.id,project,version:detail.version,...f}))}>
 <b>Assignment {t.id} · {t.state}</b><small>Main {t.main} · Architecture {t.architecture}</small>
 <p>{t.next}</p>{t.criteria.map(c=><p key={c.id}>{c.id} · {c.status}</p>)}
 {t.current&&!!t.actions.length&&<><label>Review<select required name="state"><option value="">Choose a decision</option>
 {t.actions.map(a=><option value={a} key={a}>{{changes:'Request changes',approved:'Approve work',review:'Submit for review'}[a]}</option>)}</select></label>
 <label>Note<textarea required name="note" maxLength={2000}/></label><button disabled={locked}>Record review</button></>}
 </form>)}</>}
 </>
}
function Panel({close}){
 const [source,select]=useState('hrm'),[home,setHome]=useState(),[info,setInfo]=useState(),[detail,setDetail]=useState()
 const [project,setProject]=useState(''),[cycle,refresh]=useState(0),[notice,tell]=useState(''),[busy,wait]=useState(false)
 const last=useRef(null),posting=useRef(false),dialog=useRef(null),controller=useRef()
 useEffect(()=>{const d=dialog.current;d.showModal();return()=>d.close()},[])
 useEffect(()=>{
  const request=new AbortController(),signal=request.signal;controller.current=request
  async function load(){
   const {data,error}=await supabase.rpc('company_home').abortSignal(signal)
   signal.throwIfAborted()
   if(error||!data)throw Error()
   setHome(data)
   if(!data[source])return
   const summary=await companyRequest(source,{op:'overview'},signal)
   signal.throwIfAborted();setInfo(summary)
   if(project&&source==='diversify'){
    const view=await companyRequest(source,{op:'project',project},signal)
    signal.throwIfAborted();setDetail(view)
   }
  }
  load().catch(()=>{if(!signal.aborted)tell('Could not load this view. Check your link and refresh.')})
  return()=>request.abort()
 },[source,project,cycle])
 function reset(){setHome(null);setInfo(null);setDetail(null);refresh(n=>n+1)}
 async function submit(e,build){
  e.preventDefault()
  if(posting.current||!window.confirm('Record this action in the selected workspace?'))return
  const op=build(Object.fromEntries(new FormData(e.currentTarget))),key=JSON.stringify(op)
  if(last.current?.key!==key)last.current={key,id:crypto.randomUUID()}
  if(op.op!=='accept')(op.command||op).commandKey=last.current.id
  posting.current=true;wait(true);tell('')
  try{
   await companyRequest(source,op,controller.current.signal)
   last.current=null;tell('Recorded. Refreshing from the source.');reset()
  }catch{tell('Result unconfirmed. Retry unchanged or refresh to check the source.')}
  finally{wait(false);posting.current=false}
 }
 return <dialog className="company-tools" ref={dialog} aria-label="My workspaces" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
 <header><strong>My workspaces</strong><button disabled={busy} onClick={close}>Close</button></header>
 <nav>{['hrm','diversify'].map(key=><button key={key} disabled={busy} aria-pressed={source===key} onClick={()=>{select(key);setProject('');tell('');reset()}}>{key==='hrm'?'My HR':'Diversify'}</button>)}<button disabled={busy} onClick={()=>{tell('');reset()}}>Refresh</button></nav>
 {notice&&<p role="status">{notice}</p>}
 {home&&!home[source]?<p>Account link unavailable or out of date. Ask your administrator to check the verified link.</p>:!info?!notice&&<p>Loading…</p>:source==='hrm'?<People {...{info,submit,locked:busy}}/>:<Engineering {...{info,detail,project,home,submit,locked:busy}} choose={v=>{setProject(v);setDetail(null);tell('')}}/>}
 </dialog>
}
export default function CompanyTools(){
 const [open,set]=useState(false)
 return <><button type="button" className="workspace-button" onClick={()=>set(true)}>My workspaces</button>
 {open&&createPortal(<Panel close={()=>set(false)}/>,document.body)}</>
}

import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesWork.css'

const when=d=>new Date(d).toLocaleString()
async function delivery(op,target,input={}){
 const {data,error}=await supabase.rpc('sales_delivery',{op,target,input})
 if(error)throw error
 return data
}

export function Inbox({refresh}){
 const [rows,set]=useState([]),[error,fail]=useState(''),[busy,wait]=useState(false)
 const read=()=>delivery('inbox',null).then(set).catch(e=>fail(e.message))
 useEffect(()=>{read();const timer=setInterval(read,60000);return ()=>clearInterval(timer)},[])
 async function accept(id){
  wait(true);fail('')
  try{await delivery('accept',id);await read();refresh?.()}catch(e){fail(e.message)}finally{wait(false)}
 }
 if(!rows.length&&!error)return null
 return <section className="sw"><h2>Workshop delivery inbox</h2>{error&&<p role="alert">{error}</p>}
 {rows.map(r=><details key={r.deal} open={!r.accepted_at}><summary>{r.project_name} · {r.package.opportunity} · {r.accepted_at?'Accepted':'Awaiting acceptance'} · {r.due}</summary>
 {r.package.business&&<p>{r.package.business} · {r.package.service}</p>}<p>{r.package.brief}</p><p>Scope · {r.package.scope}</p><p>Commitments · {r.package.commitments}</p><p>Stakeholders · {r.package.stakeholders}</p>
 {r.package.discovery?.map(m=><p key={m.id}>{m.problem} · {m.answer} · {m.result} · {m.next}</p>)}
 {r.package.documents?.map((d,i)=><p key={i}><a target="_blank" rel="noreferrer" href={d.url}>{d.title}</a></p>)}
 {r.accepted_at?<p>Kickoff created · {when(r.accepted_at)}</p>:<button disabled={busy} onClick={()=>accept(r.deal)}>Accept and create project kickoff</button>}</details>)}</section>
}

export function Inquiries({org,revision,onOpen}){
 const [rows,set]=useState([]),[error,fail]=useState('')
 const read=reviewed=>supabase.rpc('sales_inquiries',{org,reviewed}).then(({data,error})=>error?fail(error.message):set(data||[]))
 useEffect(()=>{if(org==='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25')read(null)},[org,revision])
 if(!rows.length&&!error)return null
 return <section className="sw"><h2>Website inquiries</h2>{error&&<p role="alert">{error}</p>}
 {rows.map(r=><details key={r.request}><summary>{r.payload.name} · {when(r.created_at)} · {r.contact?'Assigned':'Check for matches or restrictions'}</summary>
 <p>{r.payload.company_name} · {r.payload.email}</p><p>{r.payload.referral} {r.payload.medium} {r.payload.campaign}</p><p>{r.payload.notes}</p>
 {r.contact&&<button onClick={()=>onOpen(r.contact)}>Open contact</button>}
 <button onClick={()=>read(r.request)}>Mark inquiry reviewed</button></details>)}</section>
}

export function DealList({org,revision,select}){
 const [rows,set]=useState(),[error,fail]=useState('')
 useEffect(()=>{let live=true;supabase.rpc('sales_work_board',{org}).then(({data,error})=>{if(live)error?fail(error.message):set(data.deals||[])})
 return ()=>{live=false}},[org,revision])
 return <section className="sw"><h2>Opportunities</h2>{error||(!rows?'Loading deals…':!rows.length?'No deals yet.':rows.map(d=>
 <button className="sw-line" key={d.id} onClick={()=>select(d.id)}><b>{d.name}</b><span>{d.stage} · {d.milestone||d.state}</span><span>{d.due?when(d.due):d.state==='open'?'Missing next step':d.accepted?'Delivery accepted':d.handed?'Workshop linked':d.review_requested?'Delivery approval requested':'Review close'}</span></button>))}</section>
}

export default function Deal({id,admin=false,actor,revision,onChange}){
 const [r,set]=useState(),[error,fail]=useState(''),[busy,wait]=useState(false),[rev,reload]=useState(0)
 const pending=useRef(null)
 useEffect(()=>{let live=true;delivery('details',id).then(d=>{if(live)set(d)}).catch(e=>{if(live)fail(e.message)});return ()=>{live=false}},[id,rev,revision])
 async function save(e,op,input={}){
  e.preventDefault()
  const form=e.currentTarget
  if(busy)return
  wait(true);fail('')
  try{
   const f=new FormData(form)
   const p={...Object.fromEntries(f),...input,documents:f.getAll('documents'),version:r.deal.updated_at}
   if(!p.due)delete p.due
   else if(op!=='submit')p.due=new Date(p.due).toISOString()
   const key=JSON.stringify(p)
   if(op==='next'){
    if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()}
    p.id=pending.current.id
   }
   await delivery(op,id,p)
   pending.current=null;form.reset();reload(n=>n+1);onChange?.(op)
  }catch(e){fail(e.message)}finally{wait(false)}
 }
 if(!r)return <p>{error||'Loading opportunity…'}</p>
 const allowed=admin||actor===r.deal.owner_id
 const d=r.deal.details
 return <section className="sw"><h2>{r.deal.name} · {r.stage}</h2>
 <p>{d.service} · {d.source} · {d.amount} {d.currency} · {d.description}</p>
 {r.approval_notes?.map((note,i)=><p key={i}>Requested scope · {note}</p>)}
 <p>{d.decision} {d.decision_note}</p>
 {r.meetings?.map(m=><p key={m.id}>{when(m.date)} · {m.problem} · {m.answer} · {m.result} · {m.next}</p>)}
 <button type="button" onClick={()=>reload(n=>n+1)}>Refresh deal and handoff</button>
 {error&&<p role="alert">{error}</p>}
 {r.tasks?.map(t=><form key={t.id} onSubmit={e=>save(e,'finish',{id:t.id})}><span>{t.title} · {when(t.due_at)}</span>
 {(admin||actor===t.assignee_id)&&<button disabled={busy}>Complete</button>}</form>)}
 {allowed&&r.stage==='open'&&<>
 <form onSubmit={e=>save(e,'next')}><label>My next action<input name="title" required/></label><label>Due<input type="datetime-local" name="due" required/></label><button disabled={busy}>Schedule</button></form>
 <form onSubmit={e=>save(e,'decision')}><label>Decision<select name="decision" defaultValue="" required><option value="">Select</option><option value="proposal">Proposal sent</option><option value="nurture">Nurture</option><option value="won">Won</option><option value="lost">Lost</option></select></label>
 <label>Evidence or loss reason<textarea required name="note"/></label><label>Next action if open<input type="datetime-local" name="due"/></label><button disabled={busy}>Record decision</button></form></>}
 {r.configured_receiver&&admin&&r.receipt&&!r.delivery&&!r.receivers?.some(m=>m.id===r.configured_receiver)&&<p role="alert">The business recipient is unavailable for this project. Check eligibility or update routing before submission.</p>}
 {r.delivery?<p>{r.delivery.accepted_at?'Delivery accepted · kickoff created':'Awaiting delivery acceptance'} · {r.receivers?.find(a=>a.id===r.delivery.receiver)?.name} · {r.delivery.due}</p>:
 r.stage==='won'&&(!admin||!r.receipt?<p>Administrator approval in Workshop handoff required.</p>:
 <form onSubmit={e=>save(e,'submit')}><label>Receiving project manager<select name="receiver" required defaultValue=""><option value="">Select manager</option>{r.receivers?.filter(m=>!r.configured_receiver||m.id===r.configured_receiver).map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>
 <label>Agreed scope<textarea required name="scope" defaultValue={d.description}/></label><label>Promises and milestones<textarea required name="commitments"/></label>
 <label>Stakeholders<textarea required name="stakeholders"/></label><label>Kickoff due<input required name="due" type="date"/></label>
 {r.documents?.filter(l=>l.url?.startsWith('https://')).map(l=><label key={l.id}><input type="checkbox" name="documents" value={l.id}/>{l.title}</label>)}
 <small>Includes the approved brief and discovery answers above. Only select links the project manager may access.</small><button disabled={busy}>Submit for delivery acceptance</button></form>)}
 </section>
}

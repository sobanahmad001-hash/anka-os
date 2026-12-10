import {useEffect,useState,useRef} from 'react'
import {supabase} from '../lib/supabase'
function PublicIdentity({facts=[],details}){
 const digits=v=>String(v||'').replace(/\D/g,'')
 function contactType(field){
   const norm=field==='phone'?digits:v=>String(v||'').trim().toLowerCase()
   const value=norm(details[field]);if(!value)return 'Missing from contact'
   const hits=facts.filter(f=>f.kind.endsWith('_'+field)&&norm(f.value)===value)
   const roles=new Set(hits.map(f=>f.kind.startsWith('owner_business')?'Published owner business contact':'Published company contact'))
   return roles.size===1?[...roles][0]:roles.size?'Conflicting public labels · review sources':'Unverified'
 }
 return <section><h3>Public business identity</h3><p>Owner named in public sources: {facts.filter(f=>f.kind==='owner').map(f=>f.value).join(', ')||'Unverified'}</p>
 <p>Saved phone: {contactType('phone')} · Saved email: {contactType('email')}</p>
 {facts.map((f,i)=><details key={i}><summary>{f.value} · {f.date}</summary><p>{f.quote}</p><a href={f.url} target="_blank" rel="noreferrer">Review public source</a></details>)}</section>
}
const stages=['Initial contact','Follow-up','Meeting scheduled','Qualified handoff','Disqualified']
const outcomes=['Connected','Left voicemail','No answer','Busy','Wrong number','Callback requested','Not interested','Meeting booked']
export default function SalesLeadCycle({record,onResearch,onUpdated}){
 const [company,setCompany]=useState(null),[brief,setBrief]=useState(null),[message,setMessage]=useState(''),[queue,setQueue]=useState(''),[busy,setBusy]=useState(false),[stage,setStage]=useState('Follow-up')
 const [logged,setLogged]=useState([])
 const retry=useRef(null)
 useEffect(()=>{
   let active=true
   async function fetchBrief(){
     const link=await supabase.from('sales_relations').select('business:sales_records!related_id(id,name,details)').eq('record_id',record.id).eq('relation','company').limit(2)
     if(link.error)throw link.error
     if(link.data.length!==1||!link.data[0].business){if(active)setMessage('Choose one linked company to see its research.');return}
     const c=link.data[0].business
     const [runs,entries,job,activity]=await Promise.all([
       supabase.from('sales_research_runs').select('result').eq('company_id',c.id).eq('mode','research').eq('status','complete').order('created_at',{ascending:false}).limit(1),
       supabase.from('sales_research_entries').select('payload').eq('kind','brief').eq('company_id',c.id).order('created_at',{ascending:false}).limit(1),
       supabase.from('sales_intake_research').select('state,message').eq('company_id',c.id).maybeSingle(),
       supabase.from('sales_activities').select('id,summary,occurred_at,details').eq('record_id',record.id).eq('details->>source','CallHippo').order('occurred_at',{ascending:false}).limit(30)
     ])
     if(runs.error||entries.error||job.error)throw runs.error||entries.error||job.error
     if(active){setLogged((activity.data||[]).filter(a=>!a.details.rep_outcome));setCompany(c);const reviewed=entries.data[0]?.payload;setBrief(reviewed?.evidence?.length?{...reviewed,identities:runs.data[0]?.result?.identities,label:'Reviewed company brief'}:runs.data[0]?{...runs.data[0].result,label:'AI company brief · review sources'}:null);setQueue(job.data?.message||job.data?.state||'Awaiting research')}
   }
   fetchBrief().catch(e=>{if(active)setMessage(e.message)})
   return ()=>{active=false}
 },[record.id])
 async function log(e){
   e.preventDefault();const form=e.currentTarget,values=Object.fromEntries(new FormData(form)),fingerprint=JSON.stringify([record.id,stage,values]);setBusy(true)
   try{
     if(retry.current?.fingerprint!==fingerprint)retry.current={fingerprint,id:crypto.randomUUID(),at:new Date().toISOString()}
     const body={...values,at:retry.current.at,due:new Date(values.due).toISOString()}
     const {error}=await supabase.rpc('sales_lead_call',{request_id:retry.current.id,contact:record.id,company:company.id,body,stage})
     if(error)throw error
     setLogged(logged.filter(a=>a.id!==values.activity));retry.current=null;setMessage('Call outcome, stage and follow-up saved.');form.reset();onUpdated(stage)
   }catch(err){setMessage(err.message)}finally{setBusy(false)}
 }
 return <section className="space-y-3"><h2>Lead workspace</h2>{company&&<><p>{company.name} · {company.details.industry||'Industry unconfirmed'} · {record.details.status||'Initial contact'}</p>
 <PublicIdentity facts={brief?.identities} details={record.details}/>
 {brief?<><h3>{brief.label}</h3>{brief.evidence?.map((e,i)=><p key={i}>{e.role}: {e.text} <a href={e.url} target="_blank" rel="noreferrer">{e.date} · Source</a></p>)}<p>Hypothesis: {brief.hypothesis}</p><p>Ask: {brief.question}</p><p>Listen for: {brief.listen}</p></>:<p>Company research: {queue}</p>}
 <button onClick={onResearch}>Review research and founder handoff</button>
 <form onSubmit={log}><fieldset disabled={busy}><legend>Record call and follow-up</legend><label>Call<select name="activity"><option value="">Manual call entry</option>{logged.map(a=><option key={a.id} value={a.id}>{new Date(a.occurred_at).toLocaleString()} · {a.summary}</option>)}</select></label><label>Outcome<select name="outcome">{outcomes.map(o=><option key={o}>{o}</option>)}</select></label>
 <label>Lead stage<select value={stage} onChange={e=>setStage(e.target.value)}>{stages.map(s=><option key={s}>{s}</option>)}</select></label><label>Who answered<input name="speaker"/></label><label>Actual answer<textarea name="answer"/></label>
 {['Meeting scheduled','Qualified handoff'].includes(stage)&&<label>Appointment details<input required name="appointment"/></label>}
 <label>Next action<input required name="next"/></label><label>Due<input type="datetime-local" required name="due"/></label><button>Save call and follow-up</button></fieldset></form></>}<p role="status">{message}</p></section>
}
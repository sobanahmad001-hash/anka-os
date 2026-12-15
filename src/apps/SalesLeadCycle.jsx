import {useEffect,useState} from 'react'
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
export default function SalesLeadCycle({record,onResearch}){
 const [company,setCompany]=useState(null),[brief,setBrief]=useState(null),[message,setMessage]=useState(''),[queue,setQueue]=useState('')
 useEffect(()=>{
   let active=true
   async function fetchBrief(){
     const link=await supabase.from('sales_relations').select('business:sales_records!related_id(id,name,details)').eq('record_id',record.id).eq('relation','company').limit(2)
     if(link.error)throw link.error
     if(link.data.length!==1||!link.data[0].business){if(active)setMessage('Choose one linked company to see its research.');return}
     const c=link.data[0].business
     const [runs,entries,job]=await Promise.all([
       supabase.from('sales_research_runs').select('result').eq('company_id',c.id).eq('mode','research').eq('status','complete').order('created_at',{ascending:false}).limit(1),
       supabase.from('sales_research_entries').select('payload').eq('kind','brief').eq('company_id',c.id).order('created_at',{ascending:false}).limit(1),
       supabase.from('sales_intake_research').select('state,message').eq('company_id',c.id).maybeSingle(),
     ])
     if(runs.error||entries.error||job.error)throw runs.error||entries.error||job.error
     if(active){setCompany(c);const reviewed=entries.data[0]?.payload;setBrief(reviewed?.evidence?.length?{...reviewed,identities:runs.data[0]?.result?.identities,label:'Reviewed company brief'}:runs.data[0]?{...runs.data[0].result,label:'AI company brief · review sources'}:null);setQueue(job.data?.message||job.data?.state||'Awaiting research')}
   }
   fetchBrief().catch(e=>{if(active)setMessage(e.message)})
   return ()=>{active=false}
 },[record.id])
 return <section className="space-y-3"><h2>Lead workspace</h2>{company&&<><p>{company.name} · {company.details.industry||'Industry unconfirmed'} · {record.details.status||'Initial contact'}</p>
 <PublicIdentity facts={brief?.identities} details={record.details}/>
 {brief?<><h3>{brief.label}</h3>{brief.evidence?.map((e,i)=><p key={i}>{e.role}: {e.text} <a href={e.url} target="_blank" rel="noreferrer">{e.date} · Source</a></p>)}<p>Hypothesis: {brief.hypothesis}</p><p>Ask: {brief.question}</p><p>Listen for: {brief.listen}</p></>:<p>Company research: {queue}</p>}
 <button onClick={onResearch}>Review research and founder handoff</button>
 <p>Use the activity form above to save a call, follow-up or booking.</p></>}<p role="status">{message}</p></section>
}
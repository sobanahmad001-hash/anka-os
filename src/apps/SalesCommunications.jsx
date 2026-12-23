import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesCommunications.css'

export function Transcript({org,id}){
 const [lines,setLines]=useState(null)
 const [retry,setRetry]=useState(0)
 useEffect(()=>{
  let live=true
  supabase.rpc('sales_communications',{company:org,activity:id}).then(({data,error})=>{
   if(live)setLines(error?false:data)
  }).catch(()=>{if(live)setLines(false)})
  return ()=>{live=false}
 },[org,id,retry])
 if(lines===null)return <p role="status">Loading transcript…</p>
 return <div className="sc-text">
  {lines===false?<p role="alert">Transcript unavailable.</p>:lines.length?
   lines.map((l,i)=><p key={i}><b>{l.track==='inbound'?'Contact':l.track==='outbound'?'Agent':'Speaker'}</b> <small>{new Date(l.at).toLocaleTimeString()}</small><br/>{l.text}</p>):
   <p>No final speech received yet. The call may have ended without a transcript.</p>}
  <button onClick={()=>{setLines(null);setRetry(n=>n+1)}}>Refresh transcript</button>
 </div>
}

function Entry({item:a,org,onOpen}){
 const [expanded,expand]=useState(false)
 const [failure,setFailure]=useState(false)
 async function open(){
  try{
   const {data,error}=await supabase.from('sales_records').select('id,name,details').eq('organization_id',org)
    .eq('kind','contact').eq('archived',false).eq('id',a.contact).single()
   if(error||!data)throw Error()
   onOpen(data)
  }catch{setFailure(true)}
 }
 const direction=['in','incoming','inbound'].includes(a.direction)?'Incoming':['out','outgoing','outbound'].includes(a.direction)?'Outgoing':''
 return <article className="sc-entry">
  <header><span>{[direction,a.kind].filter(Boolean).join(' ')}{a.state&&' · '+a.state}</span>
   <time dateTime={a.at}>{new Date(a.at).toLocaleString()}</time></header>
  <h3>{a.name}{a.company_name&&a.company_name!==a.name?' · '+a.company_name:''}</h3>
  <p>{a.subject||a.summary}</p>
  {a.outcome&&<p><b>Outcome</b> · {a.outcome}</p>}
  {a.notes&&<p>{a.notes}</p>}
  <footer>
   {(a.transcript||a.body)&&<button aria-expanded={expanded} onClick={()=>expand(!expanded)}>
    {expanded?'Hide': 'Read'} {a.transcript?'transcript':'email'}</button>}
   {onOpen&&<button onClick={open}>Open contact →</button>}
  </footer>
  {failure&&<p role="alert">Contact unavailable. Refresh the list.</p>}
  {expanded&&(a.transcript?<Transcript org={org} id={a.id}/>:<p className="sc-text">{a.body}</p>)}
 </article>
}

export default function SalesCommunications({org,target=null,onOpen,revision,manager}){
 const [term,search]=useState(''),[channel,filter]=useState(''),[page,go]=useState(0)
 const [rows,setRows]=useState(null),[retry,reload]=useState(0)
 useEffect(()=>{
  let live=true
  setRows(null)
  const timer=setTimeout(async()=>{
   try{
    const {data,error}=await supabase.rpc('sales_communications',{company:org,target,term,channel:channel||null,page_no:page})
    if(live)setRows(error||!Array.isArray(data)?false:data)
   }catch{if(live)setRows(false)}
  },term?240:0)
  return ()=>{live=false;clearTimeout(timer)}
 },[org,target,term,channel,page,revision,retry])
 return <section className="sales-desk-card sc-feed" aria-label="Communication history">
  <header><h2>{target?'Contact history':manager?'Team inbox':'My inbox'}</h2>
   <button onClick={()=>reload(n=>n+1)}>Refresh</button></header>
  <p>{manager?'Private email bodies stay with the agent.':'Use Email on a contact to send or check replies. LinkedIn and WhatsApp are manual logs.'}</p>
  <div className="sc-controls">
   {['','Incoming','Call','Email','LinkedIn','WhatsApp'].map(c=><button key={c} aria-pressed={channel===c} onClick={()=>{filter(c);go(0)}}>{c==='Call'?'Calls':c==='Email'?'Emails':c||'All'}</button>)}
   {!target&&<input type="search" maxLength={100} placeholder="Find a contact or company" aria-label="Search communications" value={term} onChange={e=>{search(e.target.value);go(0)}}/>}
  </div>
  {rows===null?<p role="status">Loading history…</p>:rows===false?<p role="alert">History unavailable. Refresh to try again.</p>:
   rows.length?rows.slice(0,25).map(a=><Entry key={a.id} item={a} org={org} onOpen={onOpen}/>):<p>No matching communications.</p>}
  {(page>0||rows?.length>25)&&<footer>
   <button disabled={!page} onClick={()=>go(page-1)}>Newer</button>
   <span>Page {page+1}</span><button disabled={!(rows?.length>25)} onClick={()=>go(page+1)}>Older</button>
  </footer>}
 </section>
}

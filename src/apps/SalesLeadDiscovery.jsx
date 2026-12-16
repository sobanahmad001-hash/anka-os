import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function rpc(name,args){
 const {data,error}=await supabase.rpc(name,args)
 if(error)throw new Error(error.message)
 return data
}

export function Discovery({org,status,refresh}){
 const max=Math.min(status.remaining||0,status.search_listings_left||0,20)
 const [quantity,setQuantity]=useState(20),[extra,setExtra]=useState(5),[message,say]=useState(''),[busy,setBusy]=useState(false)
 const lock=useRef(false)
 async function run(fn){
  if(lock.current)return
  lock.current=true;setBusy(true);say('')
  try{await fn()}catch(e){say(e.message)}finally{lock.current=false;setBusy(false)}
 }
 async function generate(){
  const {data:{user}}=await supabase.auth.getUser()
  if(!user)throw new Error('Sign in to Sales again.')
  const key='lead-search:'+org+':'+user.id
  let id=status.job||sessionStorage.getItem(key)
  if(!id){
   const requested=await rpc('sales_generation_request',{org,request_id:crypto.randomUUID(),quantity:Math.min(quantity,max)})
   id=requested.id
  }
  sessionStorage.setItem(key,id)
  let result
  try{
   const {data,error}=await supabase.functions.invoke('sales-lead-generation',{body:{id}})
   if(error)throw new Error('Search status is unconfirmed. Check the same request before starting another.')
   result=data
   if(result.phase==='staged'||result.phase==='done')result=await rpc('sales_generation_collect',{org,request_id:id})
   if(['closed','done'].includes(result.phase))sessionStorage.removeItem(key)
   const messages={starting:'Start unconfirmed. Ask your manager to check Apify Runs.',running:'Search in progress. Check results here.',closed:'Search closed without assigning leads.'}
   say(result.phase==='done'?(result.pending_review!=null?result.pending_review+' leads sent for manager review.':result.claimed+' callable leads added to My contacts with initial call tasks.'):messages[result.phase]||'Check results again.')
  }finally{await refresh()}
 }
 return <div>{status.enabled&&status.generation?<><p>{status.sector} · {status.city}, {status.state}. Up to {status.search_listings_left} listings left in your daily search budget. New leads require manager approval before assignment.</p>
 {!status.job&&max>0&&<label>Listings to search <input type="number" min="1" max={max} value={Math.min(quantity,max)} onChange={e=>setQuantity(Number(e.target.value))}/></label>}
 {!status.job&&!max&&<p>{status.remaining?'The daily search budget is used. You can claim reviewed leads if your manager has supplied a batch.':'Your daily lead allowance is used.'}</p>}
 <button type="button" disabled={busy||(!status.job&&(!max||quantity<1||!Number.isInteger(quantity)))} onClick={()=>run(generate)}>{status.job?'Check search results':'Generate leads'}</button></>:
 <><button type="button" disabled>Generate leads</button><p>Your manager enables discovery for your industry and dialing territory in Team.</p></>}
 {status.enabled&&<div>{status.extra?<p>Extra leads for today · {status.extra}</p>:<form onSubmit={e=>{e.preventDefault();run(async()=>{
 await rpc('sales_extra_leads',{org,op:'request',quantity:extra});say('Request sent to your manager.');await refresh()
 })}}><label>Additional leads requested <input type="number" min="1" max="1000" required value={extra} onChange={e=>setExtra(Number(e.target.value))}/></label>
 <button disabled={busy}>Request more leads</button></form>}</div>}
 <p role="status">{busy?'Checking…':message}</p></div>
}

export function ExtraLeadRequests({org}){
 const [rows,setRows]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const list=()=>rpc('sales_extra_leads',{org,op:'list'})
 useEffect(()=>{let active=true;list().then(r=>{if(active)setRows(r)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[org])
 async function update(op,row){
 setBusy(true);setError('')
 try{if(row)await rpc('sales_extra_leads',{org,op,agent:row.agent,work_day:row.day});setRows(await list())}
 catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section><h3>Extra lead requests</h3><button disabled={busy} onClick={()=>update('list')}>Refresh requests</button>
 {rows.length===0?<p>No pending requests for today.</p>:rows.map(r=><div key={r.agent}>{r.label} · {r.quantity} extra leads · {r.day}
 <button disabled={busy} onClick={()=>update('approved',r)}>Approve</button> <button disabled={busy} onClick={()=>update('declined',r)}>Decline</button></div>)}
 <p>Extra approvals increase the contact allowance. The $0.12 provider cap still applies.</p>{error&&<p role="alert">{error}</p>}</section>
}

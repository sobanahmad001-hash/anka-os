import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function rpc(name,args){
 const {data,error}=await supabase.rpc(name,args)
 if(error)throw new Error(error.message)
 return data
}

export function Discovery({org,status,refresh}){
 const [extra,setExtra]=useState(5),[message,say]=useState(''),[busy,setBusy]=useState(false)
 const lock=useRef(false)
 async function run(fn){
  if(lock.current)return
  lock.current=true;setBusy(true);say('')
  try{await fn()}catch(e){say(e.message)}finally{lock.current=false;setBusy(false)}
 }
 return <div>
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

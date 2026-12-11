import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export async function invoke(action,fields={}){
 const {data,error}=await supabase.functions.invoke('sales-hunter',{body:{...fields,action}})
 if(error){
  const response=await error.context?.json?.().catch(()=>null)
  throw Error(response?.error||'Could not confirm the provider response. Check status before retrying.')
 }
 if(data?.error)throw Error(data.error)
 return data
}

export default function HunterSetup({selected,estimate,onSaved}){
 const [connected,setConnected]=useState(null),[message,setMessage]=useState(''),[review,setReview]=useState(null),[busy,setBusy]=useState(false)
 const lead=selected.length===1?selected[0]:null
 useEffect(()=>{let current=true;invoke('status').then(r=>{if(current)setConnected(r.connected)}).catch(()=>{if(current)setMessage('Connection status unavailable.')});return()=>{current=false}},[])
 useEffect(()=>setReview(null),[lead?.id,lead?.revision])
 async function run(action,fields){
  setBusy(true);setMessage('');setReview(null)
  try{
   const result=await invoke(action,fields)
   if(action==='preview')setReview(result)
   else if(action==='run'){setMessage('Hunter result · '+result.outcome);onSaved()}
   else{setConnected(result.connected);setMessage('Verified · '+result.balance+' available')}
  }catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 return <section className="sales-desk-card"><h2>Hunter · {connected===null?'Checking setup':connected?'Connected':'Not connected'}</h2>
 <details><summary>{connected?'Replace API key':'Connect Hunter'}</summary>
 <form onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('hunterKey');const key=input.value;input.value='';run('connect',{key})}}>
 <label>Hunter API key<input type="password" autoComplete="off" name="hunterKey" required minLength={12} maxLength={256}/></label>
 <button disabled={busy}>Check and save securely</button></form>
 <p>The free account check validates the key before encrypted storage. Saved keys cannot be viewed here.</p></details>
 {connected&&<button disabled={busy} onClick={()=>run('check')}>Check balance · free</button>}
 <p>{estimate.find} to find · {estimate.verify} to verify · {estimate.skipped} already verified or ineligible. Estimated maximum {estimate.credits} shared credits, or {estimate.find} searches and {estimate.verify} verifications on separate quotas.</p>
 <p>Select one eligible prospect to review a lookup. Email verification never establishes ownership.</p>
 <button disabled={busy||!connected||!lead||!estimate.find&&!estimate.verify} onClick={()=>run('preview',{id:lead.id,revision:lead.revision})}>Review lookup</button>
 {review&&lead&&review.id===lead.id&&<div><p>Send to Hunter · {Object.values(review.params).join(' · ')} · up to {review.cost} {review.unit} of {review.remaining} remaining.</p>
 <button disabled={busy} onClick={()=>run('run',{id:lead.id,revision:lead.revision,confirmed:review})}>Confirm one {review.kind==='verify'?'verification':'email lookup'}</button>
 <button onClick={()=>setReview(null)}>Cancel</button></div>}
 <p role="status">{busy?'Checking…':message}</p>
 </section>
}

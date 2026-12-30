import {reviewDelayed} from '../data/salesManagerOps.js'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesCallReview.css'

const progress={
 waiting:'Waiting for final words and call completion…',sent:'Preparing summary…',taken:'Preparing summary…',running:'Summarizing…',
 text:'Transcript only',empty:'No final speech received yet.',unconfirmed:'Transcription start was unconfirmed.',
 unavailable:'AI review unavailable. Check the Sales provider.',failed:'Summary unavailable. Review the transcript.',
 budget:'AI budget reached. Review the transcript.'
}
const fields=[['needs','Customer needs'],['objections','Objections'],['signals','Buying signals'],['commitments','Commitments']]
const pending=r=>['waiting','taken','sent','running','empty'].includes(r.state)
export function useReviews(org,events,revision,team=false){
 const [state,set]=useState(null),[version,refresh]=useState(0)
 const ids=team?'team':events.filter(e=>e.kind==='Call').map(e=>e.id).join(',')
 const key=org+'|'+ids
 useEffect(()=>{
  if(!ids)return
  let live=true,timer,attempts=0
  async function load(){
   try{
    const calls=team?[]:ids.split(',')
    const result=[]
    do{
     const {data,error}=await supabase.rpc('sales_call_reviews',{company:org,calls:calls.splice(0,500)})
     if(error||!Array.isArray(data))throw Error()
     result.push(...data)
    }while(live&&calls.length)
    if(!live)return
    set({key,rows:result})
    if(result.some(r=>pending(r)&&!reviewDelayed(r))&&attempts++<15)timer=setTimeout(load,12000)
   }catch{if(live)set({key,failed:true})}
  }
  load()
  return ()=>{live=false;clearTimeout(timer)}
 },[key,ids,team,org,revision,version])
 return {...(ids&&state?.key===key?state:{}),retry:()=>refresh(n=>n+1)}
}

function Transcript({org,id}){
 const [lines,set]=useState(),[version,refresh]=useState(0)
 useEffect(()=>{
  let live=true
  set(null)
  supabase.rpc('sales_call_reviews',{company:org,calls:[id],speech:true}).then(({data,error})=>{
   if(live)set(error||!data?.[0]?false:data[0].lines||[])
  }).catch(()=>{if(live)set(false)})
  return ()=>{live=false}
 },[org,id,version])
 return <div className="reviewLines">
  {lines===false?'Transcript unavailable.':!lines?'Loading…':!lines.length?'No final speech saved.':
   lines.map((l,i)=><p key={i}><b>{l.track==='inbound'?'Channel A':l.track==='outbound'?'Channel B':'Speech'}</b> <small>{new Date(l.at).toLocaleTimeString()}</small><br/>{l.text}</p>)}
  <button type="button" onClick={()=>refresh(n=>n+1)}>Refresh transcript</button>
 </div>
}
function FollowUp({row,org,onChange}){
 const [edit,show]=useState(false),[working,lock]=useState(false),[message,tell]=useState('')
 const next=row.result.next
 async function decide(decision,form){
  if(working)return
  lock(true);tell('')
  try{
   const payload={company:org,activity:row.id,decision}
   if(form){
    const values=new FormData(form)
    payload.title_text=String(values.get('title')).trim()
    payload.deadline=new Date(values.get('time')).toISOString()
   }
   const {data,error}=await supabase.rpc('sales_review_followup',payload)
   if(error||!data)throw Error()
   tell(data.task?'Follow-up saved.':'Suggestion dismissed.')
   show(false);onChange()
  }catch{tell('Could not confirm. Check existing tasks, contact restrictions and the date. Refresh before retrying.')}
  finally{lock(false)}
 }
 if(row.task)return <p>Follow-up saved</p>
 if(row.dismissed)return <p>Suggestion dismissed</p>
 return <>
  <p><b>Suggested follow-up</b><br/>{next.text}{next.when&&<> · “{next.when}”</>}</p>
  {row.existing?<small>Check the existing task or promise before scheduling more work.</small>:
   !row.own?<small>Only the call handler can confirm a task on their own assigned contact.</small>:
   !edit?<button type="button" onClick={()=>show(true)}>Review follow-up</button>:
   <form onSubmit={e=>{e.preventDefault();decide('confirm',e.currentTarget)}}>
    <label>Task for me<input name="title" required maxLength={250} defaultValue={next.text.slice(0,250)}/></label>
    <label>Due in {Intl.DateTimeFormat().resolvedOptions().timeZone}<input name="time" type="datetime-local" required/></label>
    <small>Creates one task. No message will be sent.</small>
    <div><button className="primary" disabled={working}>Confirm task</button> <button type="button" disabled={working} onClick={()=>decide('dismiss')}>Dismiss</button></div>
   </form>}
  {message&&<small role="status">{message}</small>}
 </>
}
export function CallReview({org,row,onChange,manager}){
 const [reading,read]=useState(false)
 const result=row.result
 return <div className="aiCallReview">
  {result?<>
   <b>AI summary{(row.partial||result.partial)&&' · Partial'}</b>
   <p>{result.summary.text}</p>
   {fields.map(([key,label])=>result[key]?.length>0&&<details key={key}>
    <summary>{label} · {result[key].length}</summary>
    {result[key].map((v,i)=><p key={i}>{v.text}<br/><small>“{v.quote}”</small></p>)}
   </details>)}
   {manager&&<details className="callCoach"><summary>Manager review</summary>
    {result.coaching?<p>{result.coaching.text}<br/><small>“{result.coaching.quote}”</small></p>:<p>Insufficient evidence for coaching.</p>}
   </details>}
   <small>Check the transcript before acting on AI suggestions.</small>
   {result.next&&onChange&&<FollowUp {...{row,org,onChange}}/>}
   {result.next&&!onChange&&<p>Suggested follow-up · {result.next.text}</p>}
  </>:<small role="status">{reviewDelayed(row)?'Review delayed for over an hour. Check the saved transcript and refresh before coaching.':progress[row.state]}</small>}
  <details onToggle={e=>read(e.currentTarget.open)}><summary>Read transcript</summary>
   {reading&&<Transcript org={org} id={row.id}/>}
  </details>
 </div>
}

export function TeamReviews({org,revision}){
 const {rows,failed,retry}=useReviews(org,[],revision,true)
 const [agent,choose]=useState('')
 const handlers=[...new Set((rows||[]).map(r=>r.handler).filter(Boolean))]
 return <section className="sales-desk-card teamCallReview">
  <h2>Call reviews</h2>
  <p>Latest 50 consented calls · Manager coaching stays private.</p>
  <select aria-label="Call handler" value={agent} onChange={e=>choose(e.target.value)}>
   <option value="">All handlers</option>{handlers.map(a=><option key={a}>{a}</option>)}
  </select> <button onClick={retry}>Refresh</button>
  {failed?<p role="alert">Could not load reviews.</p>:!rows?<p>Loading…</p>:!rows.length?<p>No consented calls yet.</p>:
   rows.filter(row=>!agent||row.handler===agent).map(row=><details key={row.id}>
    <summary>{row.contact||'Unmatched caller'} · {row.handler||'Team'} · {row.incoming?'Incoming':'Outgoing'} · {new Date(row.at).toLocaleString()}</summary>
    <CallReview org={org} row={row} manager/>
   </details>)}
 </section>
}

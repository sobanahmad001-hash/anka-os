import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {routingSummary} from '../data/managerFlow.js'

export default function WorkRouting({project,stamp,cards,select}){
 const [opened,toggle]=useState(false),[retry,reload]=useState(0)
 const [result,set]=useState(null)
 useEffect(()=>{
  if(!opened)return
  let live=true
  set(null)
  supabase.rpc('sphere_work_routing',{p_project:project}).then(({data,error})=>{
   if(live)set(error||!Array.isArray(data)?false:data)
  }).catch(()=>{if(live)set(false)})
  return ()=>{live=false}
 },[project,stamp,opened,retry])
 const {items,holds,late,pending,missing}=routingSummary(result||[])
 return <details onToggle={e=>toggle(e.currentTarget.open)}>
  <summary>Ownership and handoffs</summary>
  {opened&&<>
   <button type="button" disabled={result===null} onClick={()=>reload(n=>n+1)}>Refresh routing</button>
   {result===false?<p role="alert">Routing unavailable. Check access and retry.</p>:result===null?<p role="status">Checking assignments…</p>:<>
    <p>{items.length} open · {late} overdue · {pending} pending handoffs · {missing} need coverage</p>
    {holds.map(([label,count])=><p key={label}><strong>{label}</strong> · {count} waiting</p>)}
    {!items.length&&<p>No open assignments in this project.</p>}
    {items.map(r=>{
     const card=cards.find(c=>c.kind===r.kind&&c.id===r.id)
     return <article key={r.kind+':'+r.id} className="gw-item">
      <strong>{r.title}</strong>
      <small>{r.origin}{r.writer?' · '+r.writer:''} · {r.due||'No deadline'}{r.late?' · Overdue':''}</small>
      <p>{r.blocker?'Waiting for '+r.blocker:r.next?'Next · '+r.next:'Manager review · confirm coverage'}</p>
      {r.pending&&<p>{r.outdated?'Earlier handoff is no longer actionable':'Awaiting handoff'}</p>}
      {card&&<button type="button" onClick={()=>select(card)}>Inspect assignment</button>}
     </article>
    })}
   </>}
  </>}
 </details>
}

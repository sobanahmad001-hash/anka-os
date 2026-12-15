import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

// Always use the queue's current key and title. A notice never expands access.
export default function TeamHandoffs({rows,mode,select}) {
  const [notices,set]=useState([])
  const [revision,reload]=useState(0)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const sequence=useRef(0)
  // Avoid re-querying for every keystroke in the queue filter.
  const key=JSON.stringify(rows.filter(row=>row.actionable).map(row=>[
    row.key,row.status,row.card.copy_number,row.card.design_number,row.card.revision,row.card.changes
  ]))
  useEffect(()=>{
    let active=true
    const seq=++sequence.current
    wait(false)
    fail('')
    set([])
    if(key==='[]')return
    async function sync(){
      try {
        const {data,error}=await supabase.rpc('sphere_handoffs')
        if(error||!Array.isArray(data))throw Error()
        if(active&&seq===sequence.current){set(data);fail('')}
      }catch{if(active&&seq===sequence.current) fail('Handoffs unavailable. Your assignments are still in the queue.')}
    }
    sync()
    return ()=>{active=false;sequence.current++}
  },[key,mode,revision])
  async function act(notice,row,action){
    if(busy)return
    const seq=++sequence.current
    wait(true)
    fail('')
    try{
      const {data,error}=await supabase.rpc('sphere_handoffs',{p_action:action,p_id:notice.id})
      if(error||!Array.isArray(data))throw Error()
      if(seq!==sequence.current)return
      set(data)
      if(action==='read')select(row.key)
    }catch{if(seq===sequence.current)fail('This handoff may have changed. Refresh your queue.')}
    finally{if(seq===sequence.current)wait(false)}
  }
  const current=notices.map(notice=>({notice,row:rows.find(r=>r.actionable&&r.project.project_id===notice.project
    &&r.kind===notice.kind&&r.sourceId===notice.source)})).filter(pair=>pair.row)
  const retry=error&&<p role="status" className="my-2">{error} <button className="workspace-button" type="button" onClick={()=>reload(n=>n+1)}>Retry handoffs</button></p>
  if(!current.length)return key==='[]'?null:retry
  const unread=current.filter(({notice})=>!notice.read).length
  return <details className="workspace-card p-4 my-3">
    <summary className="cursor-pointer">Handoffs · {unread} unread · {current.length} open</summary>
    <small>Resolving a notification leaves the assignment open.</small>
    {retry}
    {current.map(({notice,row})=><div className="tw-line my-2" key={notice.id}>
      <button className="text-left grow" type="button" disabled={busy} onClick={()=>act(notice,row,'read')}>
        {!notice.read&&<strong>New · </strong>}{row.project.project_name} / {row.card.title}
        <small className="block">{row.nextAction} · {new Date(notice.created).toLocaleString()}</small>
      </button>
      <button className="workspace-button" type="button" disabled={busy} onClick={()=>act(notice,row,'resolve')}>Resolve notice</button>
    </div>)}
  </details>
}

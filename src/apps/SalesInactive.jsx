import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {batchItems,reasons,selectionLimit} from '../data/salesInactive.js'
import './salesInactive.css'

function ContactInfo({row}){
 const info=row.inactive
 const company=row.company||row.details?.company_name
 return <span><strong>{row.name}</strong>{company&&company!==row.name&&<small>{company}</small>}
 {info&&<><small>{info.reason}{info.note?' · '+info.note:''}</small>
 <small>Moved by {info.by} · {new Date(info.at).toLocaleDateString()} · Owner {info.owner}</small></>}</span>
}

function ChangeDialog({org,rows,agents,restore,single,close,complete}){
 const ref=useRef(null)
 const [ids,select]=useState(single?[rows[0].id]:[]),[query,search]=useState('')
 const [reason,choose]=useState(''),[note,write]=useState(''),[agent,assign]=useState('')
 const [error,fail]=useState(''),[busy,wait]=useState(false),[blocked,protect]=useState([])
 useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close()},[])
 const selected=rows.filter(r=>ids.includes(r.id))
 const visible=rows.filter(r=>[r.name,r.company,r.details?.company_name,r.inactive?.reason,r.inactive?.owner].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 const action=restore?(agent?'Restore and reassign':'Restore'):'Move to inactive'
 async function submit(e){
  e.preventDefault()
  if(busy||!selected.length)return
  wait(true);fail('');protect([])
  try{
   const {data,error}=await supabase.rpc('sales_change_inactivity',{org,items:batchItems(selected),operation:restore?'restore':'move',reason:reason||null,note:note.trim()||null,agent:agent||null})
   if(error)throw error
   if(data?.blocked?.length){
    protect(data.blocked)
    fail('Nothing moved. Resolve open promises or appointments for '+selected.filter(r=>data.blocked.includes(r.id)).map(r=>r.name).join(', ')+'.')
   }else if(data?.changed===selected.length)complete(data.changed)
   else fail('Refresh the list to confirm the result.')
  }catch(e){fail(e.message||'Refresh and check the list before retrying.')}finally{wait(false)}
 }
 return <dialog ref={ref} className="si-dialog" aria-label={action} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
 <form onSubmit={submit}>
 <h3>{restore?'Restore contacts':'Move to inactive'}</h3>
 <p>{restore?'Returns contacts to active lists. Existing outreach restrictions stay in place.':'Hides contacts from active lists. Ownership, history and existing restrictions stay in place.'}</p>
 <fieldset disabled={busy}>
 {single?<ContactInfo row={rows[0]}/>:<>
 <input type="search" placeholder="Find in this selection" aria-label="Filter selection" value={query} onChange={e=>search(e.target.value)}/>
 <div className="si-tools"><button type="button" onClick={()=>select(visible.slice(0,selectionLimit).map(r=>r.id))}>{visible.length>selectionLimit?'Select first 100':'Select visible'} ({Math.min(visible.length,selectionLimit)})</button>
 <button type="button" onClick={()=>select([])}>Clear</button><small>{ids.length} selected</small></div>
 <div className="si-pick">{visible.map(r=><label key={r.id}><input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id)&&ids.length>=selectionLimit}
 onChange={e=>select(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/><ContactInfo row={r}/></label>)}
 {!visible.length&&<small>No matching contacts</small>}</div>
 {ids.length>visible.filter(r=>ids.includes(r.id)).length&&<small>Selection includes contacts outside this search.</small>}</>}
 {!restore&&<><label>Reason<select required value={reason} onChange={e=>choose(e.target.value)}><option value="">Select reason</option>{reasons.map(r=><option key={r}>{r}</option>)}</select></label>
 <label>{reason==='Other'?'Note required':'Note (optional)'}<input maxLength={300} required={reason==='Other'} value={note} onChange={e=>write(e.target.value)}/></label></>}
 {restore&&agents?.length>0&&<label>Assign on restore<select value={agent} onChange={e=>assign(e.target.value)}><option value="">Keep current owners</option>{agents.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label>}
 {error&&<p role="alert">{error}</p>}
 {!!blocked.length&&!single&&<button type="button" onClick={()=>{select(ids.filter(id=>!blocked.includes(id)));protect([]);fail('')}}>Deselect protected contacts</button>}
 </fieldset>
 <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
 <button className="si-primary" disabled={busy||!ids.length||(!restore&&(!reason||reason==='Other'&&!note.trim()))}>{busy?'Saving…':action+(single?'':' ('+ids.length+')')}</button></footer>
 </form></dialog>
}

export function MoveContacts({org,rows,single=false,onChange,disabled=false}){
 const [selection,open]=useState(null)
 if(!rows.length&&!selection)return null
 return <div className="si-panel">
 <button type="button" disabled={disabled} onClick={()=>open(rows)}>{single?'Move to inactive':'Select contacts to move to inactive'}</button>
 {selection&&<ChangeDialog org={org} rows={selection} single={single} close={()=>open(null)} complete={()=>{open(null);onChange()}}/>}
 </div>
}

export function InactiveContacts({org,manager,revision,onChange,count,expanded=false}){
 const [show,toggle]=useState(expanded),[result,set]=useState(null),[error,fail]=useState('')
 const [selection,open]=useState(null),[q,search]=useState(''),[limit,more]=useState(20),[retry,reload]=useState(0)
 const [notice,notify]=useState('')
 useEffect(()=>{
  if(!show)return
  let live=true
  set(null);fail('')
  supabase.rpc('sales_inactive_contacts',{org}).then(({data,error})=>{
   if(live){if(error)fail(error.message);else set(data)}
  }).catch(()=>{if(live)fail('Could not load contacts.')})
  return ()=>{live=false}
 },[show,org,revision,retry,count])
 const canRestore=manager||org!=='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
 const rows=(result?.rows||[]).filter(r=>[r.name,r.company,r.inactive.reason,r.inactive.owner,r.inactive.by].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
 return <div className="si-panel">
 <button type="button" aria-expanded={show} onClick={()=>toggle(!show)}>{show?'▾':'▸'} Inactive contacts {count!=null?'('+count+')':''}</button>
 {show&&<div className="si-list">
 {notice&&<p role="status">{notice}</p>}
 {error?<p role="alert">{error} <button type="button" onClick={()=>reload(n=>n+1)}>Retry</button></p>:!result?<p>Loading inactive contacts…</p>:<>
 <input type="search" aria-label="Search inactive contacts" placeholder="Search inactive contacts" value={q} onChange={e=>{search(e.target.value);more(20)}}/>
 {!canRestore&&<p>A manager reviews inactive contacts before restoring them.</p>}{canRestore&&!!rows.length&&<button type="button" onClick={()=>open({rows})}>Select contacts to restore</button>}
 {!rows.length&&<p>{q?'No matches.':'No inactive contacts.'}</p>}
 {rows.slice(0,limit).map(r=><div className="si-entry" key={r.id}><ContactInfo row={r}/>{canRestore&&<button type="button" onClick={()=>open({rows:[r],single:true})}>{manager?'Restore or reassign' :'Restore'}</button>}</div>)}
 {rows.length>limit&&<button type="button" onClick={()=>more(limit+20)}>Show more</button>}</>}
 {selection&&<ChangeDialog org={org} {...selection} restore agents={manager?result?.agents:null} close={()=>open(null)} complete={n=>{open(null);notify(n===1?'Contact restored.':n+' contacts restored.');reload(x=>x+1);onChange()}}/>}
 </div>}</div>
}

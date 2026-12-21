import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

const channels={overall:'Overall strategy',website:'Website',seo:'SEO',content:'Articles',social:'Social',email:'Email',paid:'Paid media',reporting:'Reporting'}
const fields={objective:'Objective',lead:'Responsible role',indicator:'Success measure',cadence:'Frequency',activities:'Deliverables and design requests',review:'Next review',result:'Observations and proposed changes',evidence:'Source and reporting period'}
function Readout({body}){
 return <dl className="space-y-2">{Object.entries({...fields,reason:'Revision requested'}).map(([k,label])=>body?.[k]&&
   <div key={k}><dt className="workspace-eyebrow">{label}</dt><dd className="whitespace-pre-wrap break-words">{body[k]}</dd></div>)}</dl>
}
export default function ChannelReview({project,initial}) {
 const [channel,choose]=useState(Object.hasOwn(channels,initial)?initial:'overall')
 const [row,set]=useState(null),[draft,edit]=useState(null),[reason,explain]=useState('')
 const [busy,wait]=useState(false),[error,fail]=useState(''),[retry,reload]=useState(0)
 const attempt=useRef(null),lock=useRef(false)
 useEffect(()=>{
   let live=true
   set(null);fail('')
   supabase.rpc('sphere_channel_review',{p_project:project,p_channel:channel}).then(({data,error})=>{
     if(!live)return
     if(!error&&data)set(data)
     else fail('Strategy unavailable. Check project access and refresh.')
   },()=>{if(live)fail('Connection unavailable.')})
   return ()=>{live=false}
 },[project,channel,retry])
 async function submit(action){
   if(!row||lock.current)return
   const input=action==='propose'?draft:action==='return'?{reason}:{}
   const args={p_project:project,p_channel:channel,p_action:action,p_revision:row.revision,p_input:input}
   const key=JSON.stringify(args)
   if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
   lock.current=true;wait(true);fail('')
   try{
     const {data,error}=await supabase.rpc('sphere_channel_review',{...args,p_request:attempt.current.id})
     if(error||!data){fail(error?.code==='40001'?'The saved revision changed. Keep a copy of your edits and reload.':'Unable to confirm this change. Check access and retry.');return}
     set(data);edit(null);explain('');attempt.current=null
   }catch{fail('No receipt. Retry without changing the inputs.')}
   finally{lock.current=false;wait(false)}
 }
 const pending=row?.status==='propose'
 return <section className="workspace-card p-5 space-y-4" aria-label="Project strategy">
   <h2 className="font-semibold text-lg">Strategy & results</h2>
   {row?.pending?.length>0&&<div>Waiting for review {row.pending.map(id=><button className="workspace-button" key={id} disabled={busy||!!draft||!!reason||channel===id} onClick={()=>{set(null);choose(id)}}>{channels[id]}</button>)}</div>}
   <label>Channel <select className="workspace-button" value={channel} disabled={busy||!!draft||!!reason}
     onChange={e=>{set(null);choose(e.target.value)}}>{Object.entries(channels).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   <p>Approval records direction only. Assign dates and people in Work. Publishing and spending require separate permission.</p>
   {error&&<div role="alert">{error} <button className="workspace-button" onClick={()=>{if(!draft||window.confirm('Discard unsaved edits and reload?')){edit(null);explain('');reload(n=>n+1)}}}>Reload</button></div>}
   {row?<><h3>{row.approved?'Approved direction':'No approved strategy yet'}</h3>
     <Readout body={row.approved}/>
     {!draft&&row.body&&row.status!=='approve'&&<div className="border rounded-lg p-4"><h3>{pending?'Proposed':'Changes requested'} · v{row.revision}</h3><Readout body={row.body}/></div>}
     {row.manage&&pending&&!draft&&<fieldset disabled={busy} className="space-y-2">
       <button className="workspace-button" disabled={!!reason} onClick={()=>submit('approve')}>Approve strategy v{row.revision}</button>
       <label>Revision note<input value={reason} onChange={e=>explain(e.target.value)} className="w-full p-2 rounded border bg-transparent"/></label>
       <button className="workspace-button" disabled={!reason.trim()} onClick={()=>submit('return')}>Request changes</button>
     </fieldset>}
     {draft?<form onSubmit={e=>{e.preventDefault();submit('propose')}}>
       <fieldset disabled={busy} className="space-y-3">
       {Object.entries(fields).map(([k,label])=>{
         const props={value:draft[k]||'',required:['objective','lead','indicator','activities'].includes(k),className:'block w-full p-2 border rounded bg-transparent',onChange:e=>edit({...draft,[k]:e.target.value})}
         return <label key={k} className="block">{label}{props.required?' *':''}{['activities','result'].includes(k)?<textarea {...props} rows={4}/>:<input {...props} type={k==='review'?'date':'text'}/>}</label>
       })}
       <button className="workspace-button">Submit proposal</button> <button type="button" className="workspace-button" onClick={()=>edit(null)}>Cancel</button></fieldset>
     </form>:row.write&&<button className="workspace-button" disabled={busy||!!reason} onClick={()=>edit(Object.fromEntries(Object.keys(fields).map(k=>[k,row.body?.[k]||''])))}>Propose strategy or update</button>}
     <details><summary>Recent decisions and versions</summary>{row.history.map(r=><details key={r.revision}><summary>v{r.revision} · {r.action} · {new Date(r.recorded_at).toLocaleString()}</summary><Readout body={r.body}/></details>)}</details>
   </>:!error&&<p role="status">Loading strategy…</p>}
 </section>
}

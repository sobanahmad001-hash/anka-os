import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'

export default function SalesHandoff({record,isAdmin,won,onReceipt}){
 const [receipt,setReceipt]=useState(null),[clients,setClients]=useState([]),[projects,setProjects]=useState([])
 const [client,setClient]=useState(''),[project,setProject]=useState('')
 const [notes,setNotes]=useState([]),[selected,setSelected]=useState([]),[brief,setBrief]=useState('')
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  const load=async()=>{
   const saved=await supabase.from('sales_handoffs').select('*').eq('deal_id',record.id).maybeSingle()
   if(!active)return
   setReceipt(saved.data);if(saved.error)setError(saved.error.message)
   if(saved.data||!isAdmin||!won)return
   const results=await Promise.all([
    supabase.from('clients').select('id,name').eq('organization_id',record.organization_id).order('name').limit(500),
    supabase.from('projects').select('id,name,client_id').eq('organization_id',record.organization_id).not('client_id','is',null).order('name').limit(500),
    supabase.from('sales_activities').select('id,summary').eq('record_id',record.id).order('occurred_at',{ascending:false}).limit(100),
    supabase.from('sales_relations').select('target:sales_records!related_id(name,kind,details)').eq('record_id',record.id),
    supabase.from('sales_document_links').select('title,url').eq('record_id',record.id),
    supabase.storage.from('sales-documents').list(record.id,{limit:100})
   ])
   if(!active)return
   const failed=results.find(r=>r.error);if(failed)setError(failed.error.message)
   setClients(results[0].data||[]);setProjects(results[1].data||[])
   setNotes([...(results[3].data||[]).filter(r=>r.target).map(r=>r.target.kind+' · '+r.target.name+(r.target.details.email?' · '+r.target.details.email:'')),...(results[2].data||[]).map(a=>a.summary),...(results[4].data||[]).map(d=>d.title+' · '+d.url),...(results[5].data||[]).map(d=>'Sales attachment · '+d.name.slice(37)+' · '+window.location.origin+'/sphere/sales?record='+record.id)])
  }
  load();return ()=>{active=false}
 },[record.id,record.organization_id,isAdmin,won])
 async function handoff(e){
  e.preventDefault();if(busy)return
  setBusy(true);setError('')
  const form=new FormData(e.currentTarget)
  try{
   const {data,error}=await supabase.rpc('sales_handoff',{target:record.id,existing_client:client||null,existing_project:project||null,client_name:form.get('clientName')||'',project_name:form.get('projectName')||'',handoff_brief:[brief,...selected,'Sales deal · '+window.location.origin+'/sphere/sales?record='+record.id].filter(Boolean).join('\n')})
   if(error)throw error
   setReceipt(data);onReceipt?.()
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section>{error&&<p role="alert">{error}</p>}{receipt?<><h2>Workshop handoff</h2><Link to={'/sphere/workspace/projects/'+receipt.project_id}>Open project</Link><pre className="whitespace-pre-wrap">{receipt.brief}</pre></>:isAdmin&&won&&<details><summary>Hand off won deal to Workshop</summary><form onSubmit={handoff} className="grid gap-3">
 <label>Client<select value={client} onChange={e=>{setClient(e.target.value);setProject('')}}><option value="">Create client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {!client&&<label>New client name<input name="clientName" required/></label>}
 <label>Project<select value={project} onChange={e=>setProject(e.target.value)}><option value="">Create draft project</option>{projects.filter(p=>p.client_id===client).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 {!project&&<label>Draft project name<input required name="projectName" defaultValue={record.name}/></label>}
 <button type="button" onClick={()=>setBrief(record.details.description||'')}>Use deal description</button>
 <label>Delivery brief and document links<textarea value={brief} onChange={e=>setBrief(e.target.value)}/></label>
 {notes.map((n,i)=><label key={i}><input type="checkbox" checked={selected.includes(n)} onChange={e=>setSelected(e.target.checked?[...selected,n]:selected.filter(v=>v!==n))}/>{n}</label>)}
 <button disabled={busy}>Confirm Workshop handoff</button></form></details>}</section>
}

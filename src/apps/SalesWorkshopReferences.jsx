import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'

export default function SalesWorkshopReferences({record,editable}){
 const [refs,setRefs]=useState([]),[options,setOptions]=useState([]),[type,setType]=useState('client'),[search,setSearch]=useState(''),[version,refresh]=useState(0),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  supabase.from('sales_workshop_references').select('id,client:agency_clients(id,name,canonical_client_id),project:projects(id,name)').eq('record_id',record.id).then(({data,error})=>{if(active){setRefs(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[record.id,version])
 useEffect(()=>{
  let active=true
  const timer=setTimeout(()=>{
   if(editable)supabase.from(type==='client'?'agency_clients':'projects').select('id,name').eq('organization_id',record.organization_id).ilike('name','%'+search.trim()+'%').order('name').order('id').limit(30).then(({data,error})=>{if(active){setOptions(data||[]);if(error)setError(error.message)}})
  },200)
  return ()=>{active=false;clearTimeout(timer)}
 },[type,search,editable,record.organization_id])
 async function link(id){
  const {error}=await supabase.from('sales_workshop_references').insert({record_id:record.id,[type+'_id']:id})
  setError(error?.message||'');if(!error)refresh(n=>n+1)
 }
 return <details><summary>Existing Workshop work</summary>{error&&<p role="alert">{error}</p>}
 <ul>{refs.map(r=><li key={r.id}>{r.client?<Link to={'/sphere/clients/'+r.client.canonical_client_id}>{r.client.name}</Link>:r.project?<Link to={'/sphere/workspace/projects/'+r.project.id}>{r.project.name}</Link>:null}</li>)}</ul>
 {editable&&<><label>Link existing<select value={type} onChange={e=>setType(e.target.value)}><option value="client">Client</option><option value="project">Project</option></select></label>
 <label>Find Workshop work<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
 <ul>{options.filter(o=>!refs.some(r=>r[type]?.id===o.id)).map(o=><li key={o.id}><button onClick={()=>link(o.id)}>Link {o.name}</button></li>)}</ul></>}</details>
}

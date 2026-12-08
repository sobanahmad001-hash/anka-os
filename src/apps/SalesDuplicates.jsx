import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export default function SalesDuplicates({record,isAdmin,onOpen,onChange}){
 const [candidates,setCandidates]=useState([]),[merged,setMerged]=useState([]),[choice,setChoice]=useState(null)
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[search,setSearch]=useState(record.name)
 useEffect(()=>{
  let active=true
  const timer=setTimeout(async()=>{
   const [matches,merges]=await Promise.all([
    supabase.from('sales_records').select('*').eq('organization_id',record.organization_id).eq('kind',record.kind).eq('archived',false).neq('id',record.id).ilike('name','%'+search.trim()+'%').order('name').limit(20),
    supabase.from('sales_merges').select('source:sales_records!source_id(*),kept:sales_records!kept_id(*)').or('source_id.eq.'+record.id+',kept_id.eq.'+record.id)
   ])
   if(active){setCandidates(matches.data||[]);setMerged(merges.data||[]);setError((matches.error||merges.error)?.message||'')}
  },200)
  return ()=>{active=false;clearTimeout(timer)}
 },[record.id,record.kind,record.organization_id,search])
 async function combine(){
  setBusy(true)
  try{
   const {error}=await supabase.rpc('sales_merge_duplicates',{kept:record.id,source:choice.id})
   if(error)throw error
   setChoice(null);onChange()
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <details><summary>Duplicate review {candidates.length>0?'('+candidates.length+')':''}</summary>
 {error&&<p role="alert">{error}</p>}
 {merged.map(m=>{const other=m.source.id===record.id?m.kept:m.source;return <p key={other.id}>Combined record · <button onClick={()=>onOpen(other)}>{other.name}</button> · original notes and documents</p>})}
 {!record.archived&&<><label>Find possible duplicates<input value={search} onChange={e=>{setChoice(null);setSearch(e.target.value)}}/></label>
 <ul>{candidates.map(r=><li key={r.id}><button onClick={()=>setChoice(r)}>{r.name}</button> · {r.details.email||r.details.website||r.id}</li>)}</ul>
 {choice&&<section><h3>Review {choice.name}</h3><p>Keep {record.name} ({record.id}). Archive {choice.name} ({choice.id}). The kept record takes missing details and related links. Original notes and documents remain accessible through the combined record.</p>
 <dl>{Object.entries(choice.details).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
 {isAdmin&&<button disabled={busy} onClick={combine}>Confirm and combine these records</button>}<button onClick={()=>setChoice(null)}>Cancel</button></section>}</>}</details>
}

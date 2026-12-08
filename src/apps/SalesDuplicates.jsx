import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
export default function SalesDuplicates({record,onOpen}){
 const [matches,setMatches]=useState([]),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  supabase.from('sales_records').select('*').eq('organization_id',record.organization_id).eq('kind',record.kind).eq('archived',false).neq('id',record.id).ilike('name',record.name).order('id').limit(25).then(({data,error})=>{if(active){setMatches(data||[]);setError(error?.message||'')}})
  return ()=>{active=false}
 },[record.id,record.kind,record.name,record.organization_id])
 return <details><summary>Possible duplicates · {matches.length}</summary>{error&&<p role="alert">{error}</p>}{matches.length?<ul>{matches.map(m=><li key={m.id}><button onClick={()=>onOpen(m)}>{m.name}</button> · {m.details.email||m.details.website||m.id}</li>)}</ul>:<p>No other visible records have this name.</p>}</details>
}

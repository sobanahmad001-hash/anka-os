import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export function SalesChoices({org,isAdmin}){
 const [choices,setChoices]=useState([]),[error,setError]=useState(''),[version,refresh]=useState(0)
 useEffect(()=>{
  let active=true
  supabase.from('sales_choices').select('*').eq('organization_id',org).order('category').order('value').then(({data,error})=>{if(active){setChoices(data||[]);setError(error?.message||'')}})
  return ()=>{active=false}
 },[org,version])
 async function save(e){
  e.preventDefault();const form=e.currentTarget,d=new FormData(form)
  const {error}=await supabase.from('sales_choices').insert({organization_id:org,category:d.get('category'),value:d.get('value').trim()})
  setError(error?.message||'');if(!error){form.reset();refresh(v=>v+1)}
 }
 async function toggle(c){
  const {error}=await supabase.from('sales_choices').update({retired:!c.retired}).eq('id',c.id).select('id').single()
  setError(error?.message||'');if(!error)refresh(v=>v+1)
 }
 return <>{['tags','industry','source'].map(k=><datalist id={'sales-options-'+k} key={k}>{choices.filter(c=>c.category===k&&!c.retired).map(c=><option key={c.id} value={c.value}/>)}</datalist>)}{error&&<p role="alert">{error}</p>}{isAdmin&&<details><summary>Tags, industries and lead sources</summary>
 <form onSubmit={save}><label>Category<select name="category"><option value="tags">Tag</option><option value="industry">Industry</option><option value="source">Lead source</option></select></label><label>Value<input name="value" required/></label><button>Add value</button></form>
 <ul>{choices.map(c=><li key={c.id}>{c.category} · {c.value} <button onClick={()=>toggle(c)}>{c.retired?'Restore':'Retire'}</button></li>)}</ul></details>}</>
}

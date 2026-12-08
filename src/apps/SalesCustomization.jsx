import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export function useSalesFields(org,kind,revision){
 const [fields,setFields]=useState([]),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  supabase.from('sales_fields').select('*').eq('organization_id',org).eq('kind',kind).order('label').then(({data,error})=>{if(active){setFields(data||[]);setError(error?.message||'')}})
  return ()=>{active=false}
 },[org,kind,revision])
 return {fields,error}
}

export function CustomInput({field,value,onChange}){
 const props={'aria-label':field.label,value:value??'',onChange:e=>onChange(e.target.value)}
 return <label>{field.label}{field.field_type==='checkbox'?<input type="checkbox" checked={value===true} onChange={e=>onChange(e.target.checked)}/>:field.field_type==='dropdown'?<select {...props}><option value="">Choose</option>{Array.from(new Set([...field.options,...(value?[value]:[])])).map(v=><option key={v}>{v}</option>)}</select>:<input {...props} type={field.field_type} step={field.field_type==='number'?'any':undefined}/>}</label>
}

export function SalesFieldSettings({org,kind,fields,onChange}){
 const [error,setError]=useState('')
 async function save(e){
  e.preventDefault()
  const form=e.currentTarget,d=new FormData(form),id=d.get('id')
  const values={label:d.get('label').trim(),options:d.get('options').split(',').map(v=>v.trim()).filter(Boolean)}
  const t=supabase.from('sales_fields')
  const q=id?t.update({...values,retired:d.has('retired')}).eq('id',id):t.insert({...values,organization_id:org,kind,field_type:d.get('type')})
  const {error}=await q.select('id').single();setError(error?.message||'')
  if(!error){if(!id)form.reset();onChange()}
 }
 function form(f){
  return <form key={f?.id||'new'} onSubmit={save} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={f?.id||''}/>
   <label>Field name<input required name="label" defaultValue={f?.label}/></label><label>Type<select name="type" disabled={Boolean(f)} defaultValue={f?.field_type}>{['text','number','date','checkbox','dropdown'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label>Dropdown choices, comma separated<input name="options" defaultValue={f?.options.join(', ')}/></label>
   {f&&<label><input type="checkbox" name="retired" defaultChecked={f.retired}/>Retired</label>}<button>{f?'Save field':'Create field'}</button></form>
 }
 return <details><summary>Manage {kind} fields</summary>{error&&<p role="alert">{error}</p>}{fields.map(form)}{form(null)}</details>
}
export function SalesViews({org,kind,settings,apply}){
 const [views,setViews]=useState([]),[version,refresh]=useState(0),[error,setError]=useState('')
 useEffect(()=>{
  let active=true
  supabase.from('sales_views').select('id,name,settings').eq('organization_id',org).eq('kind',kind).order('name').then(({data,error})=>{if(active){setViews(data||[]);setError(error?.message||'')}})
  return ()=>{active=false}
 },[org,kind,version])
 async function save(e){
  e.preventDefault()
  const form=e.currentTarget
  const {error}=await supabase.from('sales_views').insert({organization_id:org,kind,name:new FormData(form).get('name').trim(),settings})
  setError(error?.message||'');if(!error){form.reset();refresh(n=>n+1)}
 }
 return <details><summary>Saved views</summary>{error&&<p role="alert">{error}</p>}
  <ul>{views.map(v=><li key={v.id}><button onClick={()=>apply(v.settings)}>{v.name}</button></li>)}</ul>
  <form onSubmit={save}><label>View name<input name="name" required/></label><button>Save current view</button></form></details>
}

import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export function useSalesPipelines(org,revision){
 const [state,setState]=useState({pipelines:[],stages:[],error:''})
 useEffect(()=>{
   let active=true
   supabase.from('sales_pipelines').select('id,name,sales_stages(*)').eq('organization_id',org).order('name').then(({data,error})=>{
     if(active)setState({pipelines:data||[],stages:(data||[]).flatMap(p=>p.sales_stages.map(s=>({...s,pipeline:p.name}))).sort((a,b)=>a.pipeline.localeCompare(b.pipeline)||a.position-b.position||a.id.localeCompare(b.id)),error:error?.message||''})
   })
   return ()=>{active=false}
 },[org,revision])
 return state
}

export function PipelineSettings({org,pipelines,stages,onChange}){
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 async function submit(e){
   e.preventDefault()
   const form=e.currentTarget,data=new FormData(form),type=data.get('type')
   setBusy(true);setError('')
   try{
     let request
     if(type==='pipeline')request=supabase.from('sales_pipelines').insert({organization_id:org,name:data.get('name').trim()})
     else if(type==='rename')request=supabase.from('sales_pipelines').update({name:data.get('name').trim()}).eq('id',data.get('pipeline'))
     else{
       const values={name:data.get('name').trim(),position:Number(data.get('position')),outcome:data.get('outcome')}
       request=type==='new'?supabase.from('sales_stages').insert({...values,pipeline_id:data.get('pipeline')}):supabase.from('sales_stages').update({...values,retired:data.has('retired')}).eq('id',type)
     }
     const {error}=await request.select('id').single()
     if(error)throw error
     if(type==='new'||type==='pipeline')form.reset()
     onChange()
   }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 function stageFields(s){
   return <><label>Stage name<input required name="name" defaultValue={s?.name}/></label>
     <label>Order<input required type="number" name="position" defaultValue={s?.position??10}/></label>
     <label>Outcome<select name="outcome" defaultValue={s?.outcome||'open'}>{['open','won','lost'].map(x=><option key={x}>{x}</option>)}</select></label></>
 }
 return <details><summary>Manage pipelines and stages</summary>{error&&<p role="alert">{error}</p>}
   <form onSubmit={submit}><input type="hidden" name="type" value="pipeline"/><label>Pipeline name<input required name="name"/></label><button disabled={busy}>Add pipeline</button></form>
   {pipelines.map(p=><details key={p.id}><summary>{p.name}</summary><form onSubmit={submit}><input type="hidden" name="type" value="rename"/><input type="hidden" name="pipeline" value={p.id}/><label>Pipeline name<input required name="name" defaultValue={p.name}/></label><button disabled={busy}>Rename pipeline</button></form>{stages.filter(s=>s.pipeline_id===p.id).map(s=><form key={s.id} onSubmit={submit}><input type="hidden" name="type" value={s.id}/>{stageFields(s)}<label><input type="checkbox" name="retired" defaultChecked={s.retired}/>Retired</label><button disabled={busy}>Save stage</button></form>)}
   <form onSubmit={submit}><input type="hidden" name="type" value="new"/><input type="hidden" name="pipeline" value={p.id}/>{stageFields()}<button disabled={busy}>Add stage</button></form></details>)}
 </details>
}

export function DealBoard({rows,stages,onOpen}){
 return <div className="flex gap-3 overflow-x-auto pb-3" aria-label="Deal pipeline board">{stages.filter(s=>!s.retired||rows.some(r=>r.stage_id===s.id)).map(s=><section key={s.id} className="min-w-48 flex-1 rounded-xl border p-3"><h3 className="font-semibold">{s.name}</h3><small>{s.pipeline} · {s.outcome}</small><ul>{rows.filter(r=>r.stage_id===s.id).map(r=><li key={r.id}><button className="my-2 w-full rounded border p-2 text-left" onClick={()=>onOpen(r)}>{r.name}<small className="block">{r.details.amount||'Value unknown'} {r.details.currency}</small></button></li>)}</ul></section>)}</div>
}

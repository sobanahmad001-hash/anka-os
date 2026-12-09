import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

function localTime(iso){
 if(!iso)return ''
 const d=new Date(iso)
 return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
}

export default function SalesTasks({org,record,userId,access,onOpen}){
 const [filter,setFilter]=useState(record?'all':'overdue'),[page,setPage]=useState(0)
 const [rows,setRows]=useState([]),[options,setOptions]=useState([])
 const [draft,setDraft]=useState(null),[revision,refresh]=useState(0)
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true)
 useEffect(()=>{
  let active=true
  setLoading(true)
  const now=new Date().toISOString()
  let q=(record?supabase.rpc('sales_record_tasks',{target:record.id}):supabase.from('sales_tasks')).select('*,record:sales_records!record_id!inner(*)').eq('record.organization_id',org)
  if(filter==='completed')q=q.not('completed_at','is',null)
  if(filter==='overdue')q=q.is('completed_at',null).lt('due_at',now)
  if(filter==='upcoming')q=q.is('completed_at',null).gte('due_at',now)
  q.order('due_at').order('id').range(page*25,page*25+25).then(({data,error})=>{
    if(active){setRows(data||[]);setLoading(false);if(error)setError(error.message)}
  })
  return ()=>{active=false}
 },[org,record,page,filter,revision])
 const [linkOptions,setLinkOptions]=useState([]),[selected,setSelected]=useState([]),[linksReady,setLinksReady]=useState(false)
 const taskId=draft?.id
 const target=draft?.record_id
 useEffect(()=>{
  let active=true
  setLinksReady(false)
  if(taskId)Promise.all([
   supabase.from('sales_relations').select('source:sales_records!record_id(id,name),target:sales_records!related_id(id,name)').or('record_id.eq.'+target+',related_id.eq.'+target),
   supabase.from('sales_task_links').select('record_id,record:sales_records!record_id(id,name)').eq('task_id',taskId)
  ]).then(([relations,links])=>{
   if(!active)return
   if(relations.error||links.error){setError((relations.error||links.error).message);return}
   const opts=new Map()
   for(const r of relations.data||[]){const other=r.source?.id===target?r.target:r.source;if(other)opts.set(other.id,other)}
   for(const l of links.data||[])if(l.record)opts.set(l.record_id,l.record)
   setLinkOptions([...opts.values()]);setSelected((links.data||[]).map(l=>l.record_id));setLinksReady(true)
  })
  return ()=>{active=false}
 },[taskId,target])
 async function saveLinks(){
  setBusy(true)
  const {error}=await supabase.rpc('sales_set_task_links',{task:taskId,related:selected})
  setBusy(false);setError(error?.message||'');if(!error){setDraft(null);refresh(n=>n+1)}
 }
 useEffect(()=>{
  let active=true
  if(target)supabase.rpc('sales_assignees',{target}).then(({data,error})=>{if(active){setOptions(data||[]);if(error)setError(error.message)}})
  return ()=>{active=false}
 },[target])
 const edit=(key,value)=>setDraft({...draft,[key]:value})
 async function save(e){
  e.preventDefault();if(busy)return
  const due=new FormData(e.currentTarget).get('due')
  setBusy(true);setError('')
  try{
   const values={title:draft.title.trim(),assignee_id:draft.assignee_id,priority:draft.priority,due_at:new Date(due).toISOString()}
   const table=supabase.from('sales_tasks')
   const q=draft.id?table.update({...values,completed_at:draft.done?(draft.completed_at||new Date().toISOString()):null}).eq('id',draft.id):table.insert({...values,record_id:draft.record_id})
   const {error}=await q.select('id').single()
   if(error)throw error
   setDraft(null);refresh(v=>v+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone
 return <section className="space-y-3"><h2 className="text-xl">Tasks</h2><p>Task times are shown in {timeZone}.</p>{error&&<p role="alert">{error}</p>}
  <label>Show <select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}>{['all','overdue','upcoming','completed'].map(v=><option key={v}>{v}</option>)}</select></label>
  {record&&(access==='admin'||(access==='rep'&&record.owner_id===userId))&&<button onClick={()=>setDraft({record_id:record.id,title:'',due:'',assignee_id:userId,priority:'Normal'})}>Add task</button>}
  {draft&&<form onSubmit={save} className="grid gap-2 sm:grid-cols-2"><label>Task title<input required value={draft.title} onChange={e=>edit('title',e.target.value)}/></label><label>Due<input required name="due" type="datetime-local" value={draft.due} onChange={e=>edit('due',e.target.value)}/></label>
   <label>Assignee<select required value={draft.assignee_id} onChange={e=>edit('assignee_id',e.target.value)}>{options.map(u=><option value={u.user_id} key={u.user_id}>{u.user_id===userId?'Me':u.user_id}</option>)}</select></label>
   <label>Priority<select value={draft.priority} onChange={e=>edit('priority',e.target.value)}>{['Low','Normal','High'].map(v=><option key={v}>{v}</option>)}</select></label>
   {draft.id&&<label><input type="checkbox" checked={draft.done} onChange={e=>edit('done',e.target.checked)}/> Completed</label>}
   {draft.id&&linksReady&&(access==='admin'||draft.record.owner_id===userId)&&<fieldset><legend>Also show task on</legend>{linkOptions.map(r=><label key={r.id}><input type="checkbox" checked={selected.includes(r.id)} onChange={e=>setSelected(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/>{r.name}</label>)}<button type="button" disabled={busy} onClick={saveLinks}>Save task links</button></fieldset>}
   <button disabled={busy}>Save task</button><button type="button" onClick={()=>setDraft(null)}>Cancel</button></form>}
  {loading?<p>Loading tasks…</p>:!rows.length?<p>No matching tasks.</p>:<ul>{rows.slice(0,25).map(t=><li key={t.id} className="border-b py-2"><strong>{t.title}</strong> · {new Date(t.due_at).toLocaleString()} · {t.priority} · {t.completed_at?'Completed':new Date(t.due_at)<new Date()?'Overdue':'Upcoming'} {onOpen&&<button className="underline" onClick={()=>onOpen(t.record)}>{t.record.name}</button>} {(access==='admin'||(access==='rep'&&(t.record.owner_id===userId||t.assignee_id===userId)))&&<button onClick={()=>setDraft({...t,due:localTime(t.due_at),done:Boolean(t.completed_at)})}>Edit task</button>}</li>)}</ul>}
  <button disabled={!page} onClick={()=>setPage(v=>v-1)}>Previous tasks</button> <button disabled={rows.length<=25} onClick={()=>setPage(v=>v+1)}>Next tasks</button>
 </section>
}

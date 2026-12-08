import SalesTasks from './SalesTasks'
import {useSalesPipelines,PipelineSettings,DealBoard} from './SalesPipelines'
import SalesRelationships from './SalesRelationships'
import SalesTimeline from './SalesTimeline'
import { useEffect, useState } from 'react'
import { useOrganization } from '../context/OrganizationContext'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'

const fields = {
  contact: ['email','phone','title','source','status','notes'],
  company: ['website','industry','location','phone','source','notes'],
  deal: ['amount','currency','expected close date','description'],
}
const button = 'rounded-lg border px-3 py-2'
const input = 'w-full rounded-lg border border-slate-500 bg-slate-900 px-3 py-2 text-white'

export default function SalesWorkspace() {
  const { activeOrganizationId: org } = useOrganization()
  const { user } = useAuth()
  const [kind, setKind] = useState('contact')
  const [access,setAccess] = useState(null)
  const [rows,setRows] = useState([])
  const [search,setSearch] = useState('')
  const [page,setPage] = useState(0)
  const [archive,setArchive] = useState(false)
  const [record,setRecord] = useState(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [loading,setLoading] = useState(true)
  const [revision,refresh] = useState(0)
  const catalog=useSalesPipelines(org,revision)
  const [tasks,setTasks]=useState(false)
  const [board,setBoard]=useState(true)
  useEffect(() => {
    let active = true
    supabase.rpc('sales_role',{org}).then(({data,error}) => {
      if (active) { setAccess(data || 'none'); if(error) setError(error.message) }
    })
    return () => { active=false }
  },[org])
  useEffect(() => {
    let active=true
    setLoading(true)
    let query=supabase.from('sales_records').select('*').eq('organization_id',org).eq('kind',kind).eq('archived',archive)
    if(search.trim()) query=query.ilike('name','%'+search.trim()+'%')
    query.order('name').order('id').range(page*25,page*25+25).then(({data,error})=>{
      if(active){setRows(data||[]);setLoading(false);if(error)setError(error.message)}
    })
    return ()=>{active=false}
  },[org,kind,archive,page,search,revision])
  const editable=access==='admin'||(access==='rep'&&(!record?.id||record.owner_id===user.id))
  async function save(event) {
    event.preventDefault()
    if(busy||!editable)return
    setBusy(true);setError('')
    try {
      const values={name:record.name.trim(),details:record.details,visibility:record.visibility}
      if(kind==='deal'&&record.stage_id)values.stage_id=record.stage_id
      const table=supabase.from('sales_records')
      const query=record.id ? table.update({...values,archived:record.archived}).eq('id',record.id).eq('updated_at',record.updated_at)
        : table.insert({...values,organization_id:org,kind})
      const {error}=await query.select('id').single()
      if(error)throw error
      setRecord(null);refresh(n=>n+1)
    } catch(e){setError(e.message)} finally {setBusy(false)}
  }
  return <section className="mx-auto max-w-5xl space-y-5 p-4 md:p-8">
    <h1 className="text-3xl font-semibold">Sales</h1>
    {(error||catalog.error)&&<p role="alert">{error||catalog.error}</p>}
    {access==='none'?<p>Ask an organization administrator for Sales access.</p>:!access?<p>Loading Sales access…</p>:<>
    <nav aria-label="Sales records" className="flex flex-wrap gap-2">{Object.keys(fields).map(k=><button className={button} key={k} aria-pressed={kind===k} onClick={()=>{setTasks(false);setKind(k);setRecord(null);setPage(0);setSearch('')}}>{k==='company'?'Companies':k==='contact'?'Contacts':'Deals'}</button>)}<button className={button} aria-pressed={tasks} onClick={()=>{setTasks(true);setRecord(null)}}>Tasks</button></nav>
    {tasks?<SalesTasks org={org} access={access} userId={user.id} onOpen={r=>{setTasks(false);setKind(r.kind);setRecord(r)}}/>:record?<><form onSubmit={save} className="space-y-4">
      <h2 className="text-xl">{record.id?record.name:'New '+kind}</h2>
      <fieldset disabled={!editable||busy} className="grid gap-3 sm:grid-cols-2">
        <label>Name<input required maxLength={300} className={input} value={record.name} onChange={e=>setRecord({...record,name:e.target.value})}/></label>
        {fields[kind].map(key=><label className="capitalize" key={key}>{key}<input className={input} type={key==='expected close date'?'date':key==='email'?'email':'text'} value={record.details[key]||''} onChange={e=>setRecord({...record,details:{...record.details,[key]:e.target.value}})}/></label>)}
        {kind==='deal'&&<label>Pipeline stage<select className={input} value={record.stage_id||''} onChange={e=>setRecord({...record,stage_id:e.target.value})}><option value="">Default open stage</option>{catalog.stages.filter(s=>!s.retired||s.id===record.stage_id).map(s=><option key={s.id} value={s.id}>{s.pipeline} · {s.name}</option>)}</select></label>}
        <label>Visibility<select className={input} value={record.visibility} onChange={e=>setRecord({...record,visibility:e.target.value})}><option value="private">Owner and administrators</option><option value="team">Sales team</option></select></label>
        {record.id&&<label><input type="checkbox" checked={record.archived} onChange={e=>setRecord({...record,archived:e.target.checked})}/> Archived</label>}
      </fieldset>
      {editable&&<button className={button} disabled={busy}>Save {kind}</button>} <button className={button} type="button" disabled={busy} onClick={()=>setRecord(null)}>Back to list</button>
    </form>{record.id&&<SalesTasks key={'tasks'+record.id} record={record} org={org} userId={user.id} access={access}/>} {record.id&&<SalesRelationships key={record.id} record={record} editable={editable} onOpen={related=>{setKind(related.kind);setRecord(related)}}/>}{record.id&&<SalesTimeline key={record.id} recordId={record.id} editable={editable}/>}</>:<>
      <div className="flex flex-wrap items-center gap-3"><label>Search by name<input className={input} value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label>
      <label><input type="checkbox" checked={archive} onChange={e=>{setArchive(e.target.checked);setPage(0)}}/> Archived</label>
      {editable&&<button className={button} onClick={()=>setRecord({name:'',details:{},visibility:'private'})}>New {kind}</button>}</div>
      {kind==='deal'&&<><button className={button} onClick={()=>setBoard(!board)}>{board?'Table view':'Board view'}</button>{access==='admin'&&<PipelineSettings org={org} {...catalog} onChange={()=>refresh(n=>n+1)}/>}</>}
      {loading?<p>Loading records…</p>:kind==='deal'&&board?<DealBoard rows={rows.slice(0,25)} stages={catalog.stages} onOpen={setRecord}/>:rows.length?<ul className="divide-y">{rows.slice(0,25).map(row=><li key={row.id}><button className="w-full py-3 text-left underline" onClick={()=>setRecord(row)}>{row.name}</button></li>)}</ul>:<p>No matching records.</p>}
      <div className="flex gap-2"><button className={button} disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><button className={button} disabled={rows.length<=25} onClick={()=>setPage(page+1)}>Next</button></div>
    </>}</>}
  </section>
}

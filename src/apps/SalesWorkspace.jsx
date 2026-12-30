import {SalesDesk} from './SalesOnlyWorkspace.jsx'
import PipelineDesk from './SalesPipelineDesk.jsx'
import SalesBusinessAccess from './SalesBusinessAccess.jsx'
import SalesConversationDesk from './SalesConversationDesk.jsx'
import MyHR from '../components/MyHR.jsx'
import Deal,{Inbox} from './SalesDelivery.jsx'
import SalesCallAssistant from './SalesCallAssistant.jsx'
import './salesAgentDesk.css'
import WorkBoard from './SalesWorkBoard.jsx'
import SalesPhone,{CheckedDial,PhoneHealth} from './SalesEmbeddedDialer.jsx'
import SalesContactDirectory from './SalesContactDirectory.jsx'
import SalesB2BIntake from './SalesB2BIntake'
import SalesLeadCycle from './SalesLeadCycle'
import SalesResearch from './SalesResearch'
import SalesWorkshopReferences from './SalesWorkshopReferences'
import {SalesChoices} from './SalesChoices'
import SalesDuplicates from './SalesDuplicates'
import './salesWorkspace.css'
import SalesDocuments from './SalesDocuments'
import {useSalesTeam,SalesAccess} from './SalesAccess'
import SalesDashboard from './SalesDashboard'
import SalesHandoff from './SalesHandoff'
import SalesCsvPanel from './SalesCsvPanel'
import {useSalesFields,SalesFieldSettings,CustomInput,SalesViews} from './SalesCustomization'
import SalesTasks from './SalesTasks'
import {useSalesPipelines,PipelineSettings,DealBoard} from './SalesPipelines'
import SalesRelationships from './SalesRelationships'
import SalesTimeline from './SalesTimeline'
import { useEffect, useState } from 'react'
import { useOrganization } from '../context/OrganizationContext'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'

const fields = {
  contact: ['industry','email','phone','title','source','status','tags','notes'],
  company: ['website','industry','location','phone','source','tags','notes'],
  deal: ['amount','currency','expected close date','tags','description'],
}
const button = 'rounded-lg border px-3 py-2'
const input = 'w-full rounded-lg border border-slate-500 bg-slate-900 px-3 py-2 text-white'

function ContactBusiness({recordId,revision}){
  const [label,setLabel]=useState('Loading…')
  useEffect(()=>{
    let active=true
    supabase.from('sales_relations').select('company:sales_records!related_id(name)').eq('record_id',recordId).eq('relation','company')
      .then(({data,error})=>{if(active)setLabel(error?'Company lookup unavailable':(data||[]).map(row=>row.company?.name).filter(Boolean).join(', ')||'Unverified · no linked company')})
    return ()=>{active=false}
  },[recordId,revision])
  return <label>Company<input readOnly value={label}/></label>
}
function dialNumber(row){
  const raw=String(row?.details?.phone||'').trim().replace(/[ ().-]/g,'').replace(/^00/,'+')
  return /^\+?[0-9]{7,15}$/.test(raw)?raw:''
}
export default function SalesWorkspace() {
  const { activeOrganizationId: org } = useOrganization()
  const { user } = useAuth()
  const [kind, setKind] = useState('contact')
  const [communications,showCommunications]=useState(()=>new URLSearchParams(location.search).has('email_campaign'))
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
  const directory=useSalesTeam(org,revision)
  const custom=useSalesFields(org,kind,revision)
  const [filterKey,setFilterKey]=useState('')
  const [filterValue,setFilterValue]=useState('')
  const [columns,setColumns]=useState([])
  const [researchSelection,setResearchSelection]=useState(null)
  const [dialLead,setDialLead]=useState(null)
  const [checked,setChecked]=useState([])
  const [mine,setMine]=useState(false)
  const [order,setOrder]=useState('name')
  const catalog=useSalesPipelines(org,revision)
  const [advanced,showAdvanced]=useState(()=>new URLSearchParams(window.location.search).has('record'))
  const [dashboard,setDashboard]=useState(true)
  const [tasks,setTasks]=useState(false)
  const [board,setBoard]=useState(true)
  useEffect(() => {
    let active = true
    supabase.rpc('sales_role',{org}).then(({data,error}) => {
      if (active) { setAccess(data || 'none'); if(error) setError(error.message) }
    })
    return () => { active=false }
  },[org])
  const readRecords=access!==null&&(advanced||!['admin','manager','rep'].includes(access))
  useEffect(() => {
    if(!readRecords)return
    let active=true
    setLoading(true)
    const query=buildQuery()
    query.order(order,{ascending:order==='name'}).order('id').range(page*25,page*25+25).then(({data,error})=>{
      if(active){setRows(data||[]);setLoading(false);if(error)setError(error.message)}
    })
    return ()=>{active=false}
  },[readRecords,org,kind,archive,page,search,revision,mine,filterKey,filterValue,order,user.id])
  function buildQuery(){
    let query=supabase.from('sales_records').select('*').eq('organization_id',org).eq('kind',kind).eq('archived',archive)
    if(search.trim()) query=query.ilike('name','%'+search.trim()+'%')
    if(mine)query=query.eq('owner_id',user.id)
    if(filterKey&&filterValue&&(/^[a-z][a-z ]*$/.test(filterKey)||/^[a-f0-9-]{36}$/.test(filterKey)))query=query.eq('details->>'+filterKey,filterValue)
    return query
  }
  useEffect(()=>{
    const selected=new URLSearchParams(window.location.search).get('record')
    if(!selected)return
    let active=true
    supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',selected).maybeSingle().then(({data,error})=>{
      if(!active)return
      if(error||!data)setError(error?.message||'This record is unavailable.')
      else {setDashboard(false);setTasks(false);setKind(data.kind);setRecord(data)}
    })
    return ()=>{active=false}
  },[org])
  const editable=access==='admin'||(access==='rep'&&kind!=='deal'&&(!record?.id||record.owner_id===user.id))
  const listedColumns=[...fields[kind].map(k=>({key:k,label:k})),...custom.fields.filter(f=>!f.retired).map(f=>({key:f.id,label:f.label}))]
  async function bulkUpdate(e){
    e.preventDefault()
    const data=new FormData(e.currentTarget),ids=rows.slice(0,25).filter(r=>checked.includes(r.id)).map(r=>r.id)
    if(!ids.length)return
    setBusy(true);setError('')
    try{
      const {error}=await supabase.rpc('sales_bulk_update',{org,ids,new_owner:data.get('owner')||null,tag:data.get('tag')?.trim()||null})
      if(error)throw error
      setChecked([]);refresh(n=>n+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function save(event) {
    event.preventDefault()
    if(busy||!editable)return
    setBusy(true);setError('')
    try {
      const values={name:record.name.trim(),details:record.details,visibility:record.visibility}
      if(access==='admin'&&kind==='contact')values.owner_id=record.owner_id||null
      else if(access==='admin'&&record.owner_id)values.owner_id=record.owner_id
      if(kind==='deal'&&record.stage_id)values.stage_id=record.stage_id
      const table=supabase.from('sales_records')
      const query=record.id ? table.update({...values,archived:record.archived}).eq('id',record.id).eq('updated_at',record.updated_at)
        : table.insert({...values,organization_id:org,kind})
      const {error}=await query.select('id').single()
      if(error)throw error
      setRecord(null);refresh(n=>n+1)
    } catch(e){setError(e.message)} finally {setBusy(false)}
  }

  if(['admin','manager','rep'].includes(access)&&!advanced)return <>
    <div className="flex items-center justify-between p-2"><MyHR/><button className={button} onClick={()=>showAdvanced(true)}>Advanced records</button></div>
    <SalesDesk staffRole={access==='admin'?'manager':access} org={org} key={user.id+org+access}/></>
  return <SalesPhone manager={access!=='rep'} onOpen={r=>{showCommunications(false);setDashboard(false);setTasks(false);setKind('contact');setRecord(r)}} org={['admin','manager','rep'].includes(access)?org:null} onChange={()=>refresh(n=>n+1)} key={user.id+org+access}>{researchSelection?<SalesResearch org={org} userId={user.id} access={access} selected={researchSelection} onClose={()=>setResearchSelection(null)}/>:<section className="sales-workspace so-admin mx-auto max-w-6xl space-y-5 p-4 md:p-8">
    {dialLead&&['admin','manager','rep'].includes(access)&&<dialog open aria-label="Lead dialer" className="fixed inset-0 z-50 m-auto rounded-xl border p-5 shadow-xl"><h2>Call {dialLead.name}</h2><p>{dialNumber(dialLead)}</p><p>Call starts a Telnyx call.</p><CheckedDial id={dialLead.id}/> <button className={button} onClick={()=>setDialLead(null)}>Cancel</button></dialog>}
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-3xl font-semibold">Sales</h1><PhoneHealth/>{advanced&&<button className={button} onClick={()=>showAdvanced(false)}>Back to workspace</button>}<MyHR/></div>
    {!record&&['rep','manager','admin'].includes(access)&&<button className={button} aria-expanded={communications} onClick={()=>showCommunications(!communications)}>{communications?'Close inbox':'Inbox'}</button>}
    {(error||catalog.error)&&<p role="alert">{error||catalog.error}</p>}
    {access==='none'?<p>Ask an organization administrator for Sales access.</p>:!access?<p>Loading Sales access…</p>:<>
    {!record&&!communications&&access==='admin'&&<PipelineDesk key={org+user.id} org={org} actor={user.id} manager admin revision={revision} onChange={()=>refresh(n=>n+1)}
      onOpen={async r=>{const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',r.id).single();if(error)setError(error.message);else{setDashboard(false);setTasks(false);setKind(r.kind);setRecord(data)}}}/>}
    {!record&&!communications&&['admin','manager'].includes(access)&&<Inbox refresh={()=>refresh(n=>n+1)}/>}
    {!record&&communications&&['rep','manager','admin'].includes(access)&&<SalesConversationDesk key={org+user.id+access} org={org} actor={user.id} revision={revision} manager={access!=='rep'}
      onOpen={r=>{showCommunications(false);setDashboard(false);setTasks(false);setKind('contact');setRecord(r)}}/>}
    {!record&&communications?null:<>
    {!record&&<details className="so-more"><summary>Settings &amp; access</summary>
    {directory.error&&<p role="alert">{directory.error}</p>}{access==='admin'&&<SalesAccess org={org} team={directory.team} onChange={()=>refresh(n=>n+1)}/>}
    {['admin','manager'].includes(access)&&<SalesBusinessAccess key={org+user.id} org={org} onChange={()=>refresh(n=>n+1)}/>}
    <SalesChoices org={org} isAdmin={access==='admin'}/>
    </details>}
    <nav aria-label="Sales records" className="flex flex-wrap gap-2">{<button className={button} aria-pressed={dashboard} onClick={()=>{setDashboard(true);setTasks(false);setRecord(null)}}>Dashboard</button>}{Object.keys(fields).map(k=><button className={button} key={k} aria-pressed={!dashboard&&!tasks&&kind===k} onClick={()=>{setDashboard(false);setTasks(false);setChecked([]);setColumns([]);setFilterKey('');setFilterValue('');setKind(k);setRecord(null);setPage(0);setSearch('')}}>{k==='company'?'Companies':k==='contact'?'Contacts':'Deals'}</button>)}<button className={button} aria-pressed={tasks} onClick={()=>{setDashboard(false);setTasks(true);setRecord(null)}}>Tasks</button></nav>
    {['rep','manager','admin'].includes(access)&&(!record||record.id&&record.kind==='contact'&&!record.archived)&&<WorkBoard key={org+(record?.id||'queue')} org={org} actor={user.id} revision={revision} manager={access!=='rep'} contact={record} onChange={()=>refresh(n=>n+1)}
     onOpen={async r=>{const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',r.id).single();if(error)setError(error.message);else{setDashboard(false);setTasks(false);setKind('contact');setRecord(data)}}}
     onDeal={async id=>{const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',id).single();if(error)setError(error.message);else{setDashboard(false);setTasks(false);setKind('deal');setRecord(data)}}}/>}
    {dashboard?<SalesDashboard org={org} catalog={catalog} onOpen={r=>{setDashboard(false);setKind(r.kind);setRecord(r)}}/>:tasks?<SalesTasks org={org} access={access} userId={user.id} onOpen={r=>{setTasks(false);setKind(r.kind);setRecord(r)}}/>:record?<><form onSubmit={save} className="space-y-4">
      <h2 className="text-xl">{record.id?record.name:'New '+kind}</h2>
      {editable&&record.id&&!record.archived&&['contact','company'].includes(record.kind)&&<button type="button" className={button} onClick={()=>setResearchSelection([record])}>Sales Research</button>}
      {record.id&&<a href={'/sphere/sales?record='+encodeURIComponent(record.id)}>Permanent record link</a>}
      <fieldset disabled={!editable||busy} className="grid gap-3 sm:grid-cols-2">
        <label>Name<input autoFocus={!record.id} required maxLength={300} className={input} value={record.name} onChange={e=>setRecord({...record,name:e.target.value})}/></label>
        {record.id&&kind==='contact'&&<ContactBusiness key={record.id} recordId={record.id} revision={revision}/>}
        {fields[kind].map(key=><label className="capitalize" key={key}>{key}<input className={input} list={['tags','industry','source'].includes(key)?'sales-options-'+key:undefined} type={key==='expected close date'?'date':key==='email'?'email':'text'} value={record.details[key]||''} onChange={e=>setRecord({...record,details:{...record.details,[key]:e.target.value}})}/></label>)}
        {kind==='deal'&&<label>Pipeline stage<select className={input} value={record.stage_id||''} onChange={e=>setRecord({...record,stage_id:e.target.value})}><option value="">Default open stage</option>{catalog.stages.filter(s=>!s.retired||s.id===record.stage_id).map(s=><option key={s.id} value={s.id}>{s.pipeline} · {s.name}</option>)}</select></label>}
        {custom.fields.filter(f=>!f.retired).map(f=><CustomInput key={f.id} field={f} value={record.details[f.id]} onChange={v=>setRecord({...record,details:{...record.details,[f.id]:v}})}/>)}
        {access==='admin'&&<label>Owner<select className={input} value={record.owner_id||(kind==='contact'?'':user.id)} onChange={e=>setRecord({...record,owner_id:e.target.value})}>{kind==='contact'&&<option value="">Unassigned</option>}{directory.team.filter(m=>m.access_level==='admin'||m.access_level==='rep'||m.user_id===record.owner_id).map(m=><option key={m.user_id} value={m.user_id}>{m.name}</option>)}</select></label>}
        <label>Visibility<select className={input} value={record.visibility} onChange={e=>setRecord({...record,visibility:e.target.value})}><option value="private">Owner and administrators</option><option value="team">Sales team</option></select></label>
        {record.id&&<label><input type="checkbox" checked={record.archived} onChange={e=>setRecord({...record,archived:e.target.checked})}/> Archived</label>}
      </fieldset>
      {editable&&<button className={button} disabled={busy}>Save {kind}</button>} <button className={button} type="button" disabled={busy} onClick={()=>setRecord(null)}>Back to list</button>
    </form>{record.id&&record.kind==='contact'&&editable&&!record.archived&&<SalesLeadCycle key={record.id} record={record} onResearch={()=>setResearchSelection([record])} onUpdated={status=>{setRecord({...record,details:{...record.details,status}});refresh(n=>n+1)}}/>}{record.id&&record.kind!=='contact'&&<SalesWorkshopReferences key={'workshop'+record.id} record={record} editable={editable}/>} {record.id&&record.kind!=='deal'&&<SalesDuplicates key={'review'+record.id+revision} record={record} isAdmin={access==='admin'} onOpen={related=>{setKind(related.kind);setRecord(related)}} onChange={async()=>{const {data,error}=await supabase.from('sales_records').select('*').eq('id',record.id).single();if(error)setError(error.message);else setRecord(data);refresh(n=>n+1)}}/>} {record.id&&<SalesDocuments key={'docs'+record.id} recordId={record.id} editable={editable}/>} {record.id&&record.kind==='deal'&&<SalesHandoff onReceipt={()=>refresh(n=>n+1)} key={'handoff'+record.id} record={record} isAdmin={access==='admin'} won={catalog.stages.some(s=>s.id===record.stage_id&&s.outcome==='won')}/>} {record.id&&record.kind==='deal'&&!record.archived&&['admin','manager'].includes(access)&&<Deal key={record.id} id={record.id} admin={access==='admin'} actor={user.id} revision={revision} onChange={async op=>{if(op==='decision'){const {data}=await supabase.from('sales_records').select('*').eq('id',record.id).single();if(data)setRecord(data)}refresh(n=>n+1)}}/>} {record.id&&<SalesTasks key={'tasks'+record.id} record={record} org={org} userId={user.id} access={access}/>} {record.id&&<SalesRelationships key={'links'+record.id} record={record} editable={editable} onOpen={related=>{setKind(related.kind);setRecord(related)}}/>}{record.id&&<SalesTimeline key={'timeline'+record.id+revision} recordId={record.id} editable={editable&&record.kind!=='contact'} manager={['admin','manager'].includes(access)}/>}</>:<>
      <div className="flex flex-wrap items-center gap-3"><label>Search by name<input className={input} value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label>
      <label><input type="checkbox" checked={archive} onChange={e=>{setArchive(e.target.checked);setPage(0)}}/> Archived</label>
      {editable&&<button className={button} onClick={()=>setRecord({name:'',details:{},visibility:'private'})}>New {kind}</button>}</div>
      {custom.error&&<p role="alert">{custom.error}</p>}
      <div className="flex flex-wrap gap-3"><label><input type="checkbox" checked={mine} onChange={e=>{setMine(e.target.checked);setPage(0)}}/> My records</label>
      {kind==='contact'&&<nav aria-label="Contact industry" className="flex flex-wrap gap-2">{['All industries','HVAC','U.S. Real Estate'].map(label=><button key={label} className={button} aria-pressed={label==='All industries'?filterKey!=='industry':filterKey==='industry'&&filterValue===label} onClick={()=>{setFilterKey(label==='All industries'?'':'industry');setFilterValue(label==='All industries'?'':label);setPage(0)}}>{label}</button>)}</nav>}
      <label>Filter field<select value={filterKey} onChange={e=>{setFilterKey(e.target.value);setPage(0)}}><option value="">None</option>{fields[kind].map(k=><option key={k}>{k}</option>)}{custom.fields.filter(f=>!f.retired).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      {filterKey&&<label>Equals<input value={filterValue} onChange={e=>{setFilterValue(e.target.value);setPage(0)}}/></label>}
      <label>Sort<select value={order} onChange={e=>{setOrder(e.target.value);setPage(0)}}><option value="name">Name</option><option value="created_at">Newest first</option><option value="updated_at">Recently updated</option></select></label></div>
      {kind==='contact'&&!archive&&['rep','manager','admin'].includes(access)&&<SalesContactDirectory org={org} manager={access!=='rep'} revision={revision} onChange={()=>refresh(n=>n+1)} onOpen={async r=>{const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',r.id).single();if(error)setError(error.message);else setRecord(data)}}/>}
      {kind==='contact'&&editable&&!archive&&<SalesB2BIntake org={org} onChange={()=>refresh(n=>n+1)}/>}
      <SalesCsvPanel key={kind} org={org} kind={kind} columns={[...fields[kind].map(k=>[k,k]),...custom.fields.filter(f=>!f.retired).map(f=>[f.id,f.label,f.field_type,f.options])]} allowImport={editable} buildQuery={buildQuery} onChange={()=>refresh(n=>n+1)}/>
      <SalesViews org={org} kind={kind} settings={{columns,mine,filterKey,filterValue,order,search,archive,board}} apply={s=>{setColumns(Array.isArray(s.columns)?s.columns:[]);setMine(Boolean(s.mine));setFilterKey(s.filterKey||'');setFilterValue(s.filterValue||'');setOrder(s.order||'name');setSearch(s.search||'');setArchive(Boolean(s.archive));setBoard(Boolean(s.board));setPage(0)}}/>
      {access==='admin'&&<SalesFieldSettings org={org} kind={kind} fields={custom.fields} onChange={()=>refresh(n=>n+1)}/>}
      {kind==='deal'&&<><button className={button} onClick={()=>setBoard(!board)}>{board?'Table view':'Board view'}</button>{access==='admin'&&<PipelineSettings org={org} {...catalog} onChange={()=>refresh(n=>n+1)}/>}</>}
      <details><summary>Table columns</summary>{listedColumns.map(c=><label key={c.key} className="mr-3"><input type="checkbox" checked={columns.includes(c.key)} onChange={e=>setColumns(e.target.checked?[...columns,c.key]:columns.filter(k=>k!==c.key))}/>{c.label}</label>)}</details>
      {editable&&!archive&&['contact','company'].includes(kind)&&<button className={button} disabled={!rows.slice(0,25).some(r=>checked.includes(r.id))} onClick={()=>setResearchSelection(rows.slice(0,25).filter(r=>checked.includes(r.id)))}>Sales Research for selected records</button>}
      {checked.some(id=>rows.some(r=>r.id===id))&&<form onSubmit={bulkUpdate} className="flex flex-wrap gap-2"><label>Add tag<input name="tag"/></label>{access==='admin'&&<label>Assign owner<select name="owner"><option value="">Keep current owner</option>{directory.team.filter(m=>['rep','admin'].includes(m.access_level)).map(m=><option key={m.user_id} value={m.user_id}>{m.name}</option>)}</select></label>}<button disabled={busy}>Apply to selected records</button></form>}
      {loading?<p>Loading records…</p>:kind==='deal'&&board?<DealBoard rows={rows.slice(0,25)} stages={catalog.stages} onOpen={setRecord}/>:rows.length?<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Select</th><th>Name</th>{columns.map(k=><th key={k}>{listedColumns.find(c=>c.key===k)?.label||k}</th>)}</tr></thead><tbody>{rows.slice(0,25).map(r=><tr key={r.id}><td>{(access==='admin'||(access==='rep'&&r.owner_id===user.id))&&<input type="checkbox" aria-label={'Select '+r.name} checked={checked.includes(r.id)} onChange={e=>setChecked(e.target.checked?[...checked,r.id]:checked.filter(id=>id!==r.id))}/>}</td><td><button className="py-2 underline" onClick={()=>setRecord(r)}>{r.name}</button>{kind==='contact'&&!r.archived&&(access==='admin'||access==='manager'||(access==='rep'&&r.owner_id===user.id))&&<button className={button} disabled={!dialNumber(r)} aria-label={'Call '+r.name} onClick={()=>setDialLead(r)}>Call</button>}</td>{columns.map(k=><td key={k}>{String(r.details[k]??'—')}</td>)}</tr>)}</tbody></table></div>:<p role="status">{search || mine || filterKey || page ? 'No records match these filters.' : archive ? 'No archived records.' : kind === 'contact' ? 'No contacts yet.' : kind === 'company' ? 'No companies yet.' : 'No deals yet.'}</p>}
      <div className="flex gap-2"><button className={button} disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><button className={button} disabled={rows.length<=25} onClick={()=>setPage(page+1)}>Next</button></div>
    </>}</>}</>}
    {access==='admin'&&record?.id&&record.kind==='contact'&&!record.archived&&
     <SalesCallAssistant actorId={user.id} key={user.id+org} contact={record} ready contacts={[]} onNoteSaved={()=>refresh(n=>n+1)}/>}
  </section>}</SalesPhone>
}

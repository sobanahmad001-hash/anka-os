import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

async function collect(query){
 const rows=[]
 for(let start=0;;start+=500){
  const {data,error}=await query().range(start,start+499)
  if(error)throw error
  rows.push(...data)
  if(data.length<500)return rows
 }
}
export default function SalesDashboard({org,catalog,onOpen}){
 const [mine,setMine]=useState(''),[pipeline,setPipeline]=useState(''),[since,setSince]=useState(''),[through,setThrough]=useState('')
 const [source,setSource]=useState(null),[error,setError]=useState(''),[selection,setSelection]=useState('Open deals'),[find,setFind]=useState('')
 useEffect(()=>{
  let active=true
  Promise.all([
   collect(()=>supabase.from('sales_records').select('*').eq('organization_id',org).eq('archived',false).order('id')),
   collect(()=>supabase.from('sales_tasks').select('*,record:sales_records!record_id!inner(*)').eq('record.organization_id',org).eq('record.archived',false).order('id')),
   collect(()=>supabase.from('sales_activities').select('*,record:sales_records!record_id!inner(*)').eq('record.organization_id',org).eq('record.archived',false).order('id'))
  ]).then(([records,tasks,activities])=>{if(active)setSource({records,tasks,activities})}).catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[org])
 if(error)return <p role="alert">{error}</p>
 if(!source)return <p>Loading Sales dashboard…</p>
 const stage=new Map(catalog.stages.map(s=>[s.id,s]))
 const matches=(r,date)=>r&&(!mine||r.owner_id===mine)&&(!pipeline||stage.get(r.stage_id)?.pipeline_id===pipeline)&&(!since||new Date(date)>=new Date(since+'T00:00:00'))&&(!through||new Date(date)<=new Date(through+'T23:59:59.999'))
 const deals=source.records.filter(r=>r.kind==='deal'&&matches(r,r.created_at))
 const groups={}
 for(const [outcome,title] of [['open','Open deals'],['won','Won deals'],['lost','Lost deals']])groups[title]=deals.filter(r=>stage.get(r.stage_id)?.outcome===outcome).map(r=>({r,label:r.name}))
 const now=Date.now()
 for(const [overdue,title] of [[true,'Overdue tasks'],[false,'Upcoming tasks']])groups[title]=source.tasks.filter(t=>!t.completed_at&&matches(t.record,t.due_at)&&((Date.parse(t.due_at)<now)===overdue)).map(t=>({r:t.record,label:t.title}))
 groups['Recent activity']=source.activities.filter(a=>matches(a.record,a.occurred_at)).sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)).map(a=>({r:a.record,label:a.kind+' · '+a.summary}))
 const currencies=new Map()
 for(const {r} of groups['Open deals']){
  const currency=String(r.details.currency||'').trim().toUpperCase(),amount=String(r.details.amount??'').trim()
  if(!currency||!amount||!Number.isFinite(Number(amount)))continue
  const group=currencies.get(currency)||{total:0,rows:[]};group.total+=Number(amount);group.rows.push({r,label:r.name});currencies.set(currency,group)
 }
 for(const [c,g] of currencies)groups['Pipeline value · '+c]=g.rows
 const searching=Boolean(find.trim())
 const filtered=Boolean(mine||pipeline||since||through)
 function clearFilters(){setMine('');setPipeline('');setSince('');setThrough('')}
 const hits=searching?source.records.filter(r=>r.name.toLowerCase().includes(find.trim().toLowerCase())).map(r=>({r,label:r.kind+' · '+r.name})):groups[selection]||[]
 return <section className="space-y-4"><h2 className="text-xl">Dashboard</h2>
 <label>Search contacts, companies and deals<input value={find} onChange={e=>setFind(e.target.value)}/></label>
 <div className="flex flex-wrap gap-2"><label>Record owner<select value={mine} onChange={e=>setMine(e.target.value)}><option value="">All owners</option>{[...new Set(source.records.map(r=>r.owner_id))].map(id=><option key={id}>{id}</option>)}</select></label>
 <label>Pipeline<select value={pipeline} onChange={e=>setPipeline(e.target.value)}><option value="">All pipelines</option>{catalog.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label>From<input type="date" value={since} onChange={e=>setSince(e.target.value)}/></label><label>Through<input type="date" value={through} onChange={e=>setThrough(e.target.value)}/></label></div>
 <p>{since||'Earliest record'} – {through||'Latest record'}. Deals use creation date, tasks use due date, and activities use occurrence date.</p>
 <div className="grid grid-cols-2 gap-2 md:grid-cols-3">{Object.entries(groups).map(([title,rows])=><button key={title} className="rounded-xl border p-3 text-left" onClick={()=>{setFind('');setSelection(title)}}>{title}<strong className="block text-xl">{title.startsWith('Pipeline value')?currencies.get(title.split(' · ')[1]).total.toLocaleString():rows.length}</strong></button>)}</div>
 <h3>{searching?'Search results':selection}</h3><ul>{hits.map(({r,label},i)=><li key={r.id+':'+i}><button className="underline" onClick={()=>onOpen(r)}>{label}</button></li>)}</ul>{!hits.length&&<div role="status">
  {!source.records.length?<p>No active sales records are visible to you.</p>:searching?<><p>No records match your search.</p><button type="button" onClick={()=>setFind('')}>Clear search</button></>:filtered?<><p>No items in {selection.toLowerCase()} match these filters.</p><button type="button" onClick={clearFilters}>Clear filters</button></>:<p>No items in {selection.toLowerCase()}.</p>}
 </div>}</section>
}

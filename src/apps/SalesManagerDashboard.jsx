import {useEffect, useState} from 'react'
import {supabase} from '../lib/supabase'

const contact = 'contact:sales_records!record_id!inner(id,name,organization_id)'
const fields = ['Calls made', 'Callbacks due', 'Appointments booked']

async function readPages(makeQuery) {
  const rows = []
  for (let offset = 0; ; offset += 250) {
    const {data,error} = await makeQuery().order('id').range(offset,offset+249)
    if (error) throw error
    rows.push(...data)
    if (data.length < 250) return rows
  }
}

function summarize(roster, activities, tasks) {
  const agents = new Map(roster.map(a => [a.agent_id, {id:a.agent_id,name:a.agent_name,counts:[0,0,0],events:[]}]))
  function agent(id) {
    if (!agents.has(id)) agents.set(id,{id,name:'Other contributor · '+id.slice(0,8),counts:[0,0,0],events:[]})
    return agents.get(id)
  }
  for (const row of activities) {
    const owner = agent(row.author_id)
    if (row.kind === 'Call') owner.counts[0]++
    if (row.summary.split(' · ')[0] === 'Appointment booked' || row.details?.outcome === 'Appointment booked') owner.counts[2]++
    owner.events.push({id:row.id,kind:row.kind,time:row.occurred_at,name:row.contact.name,text:row.summary})
  }
  for (const row of tasks) {
    if (!/\bcall[\s-]*backs?\b|\breturn (the )?call\b/i.test(row.title)) continue
    const owner = agent(row.assignee_id)
    owner.counts[1]++
    owner.events.push({id:row.id,kind:'Callback due',time:row.due_at,name:row.contact.name,text:row.title})
  }
  for (const owner of agents.values()) owner.events.sort((a,b)=>b.time.localeCompare(a.time))
  return [...agents.values()]
}

export default function SalesManagerDashboard({org,revision}) {
  const [days,setDays]=useState(1), [reload,setReload]=useState(0), [selected,select]=useState('')
  const [agents,setAgents]=useState(null), [error,setError]=useState('')
  useEffect(()=>{
    let current=true
    setAgents(null);setError('')
    const start=new Date();start.setHours(0,0,0,0)
    const end=new Date(start);end.setDate(end.getDate()+1)
    start.setDate(start.getDate()-days+1)
    async function load() {
      const [roster,activities,tasks]=await Promise.all([
        supabase.rpc('sales_agent_totals',{org}),
        readPages(()=>supabase.from('sales_activities').select('id,author_id,kind,summary,details,occurred_at,'+contact)
          .eq('contact.organization_id',org).gte('occurred_at',start.toISOString()).lt('occurred_at',end.toISOString())),
        readPages(()=>supabase.from('sales_tasks').select('id,assignee_id,title,due_at,'+contact)
          .eq('contact.organization_id',org).is('completed_at',null).lt('due_at',end.toISOString()))
      ])
      if (roster.error) throw roster.error
      if (current) setAgents(summarize(roster.data,activities,tasks))
    }
    load().catch(e=>{if(current)setError(e.message||'Unable to load team activity.')})
    return ()=>{current=false}
  },[org,revision,reload,days])
  const active=agents?.find(a=>a.id===selected)
  return <section className="sales-manager-overview" aria-label="Sales performance">
    <header><h2>Team performance</h2><div><select aria-label="Reporting period" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select> <button onClick={()=>setReload(n=>n+1)}>Refresh</button></div></header>
    {error?<p role="alert">{error}</p>:!agents?<p role="status">Loading team performance…</p>:<>
      <div className="sales-manager-metrics">{fields.map((label,i)=><div key={label}><span>{label}</span><strong>{agents.reduce((n,a)=>n+a.counts[i],0)}</strong><small>{['Logged calls in period','Open through today, including overdue','Booking outcomes logged in period'][i]}</small></div>)}</div>
      <section className="sales-desk-card"><h2>Agent activity</h2>{agents.length?<div style={{overflowX:'auto'}}><table><thead><tr><th>Agent</th>{fields.map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{agents.map(a=><tr key={a.id}><td><button aria-expanded={active?.id===a.id} onClick={()=>select(active?.id===a.id?'':a.id)}>{a.name} ›</button></td>{a.counts.map((n,i)=><td key={i}>{n}</td>)}</tr>)}</tbody></table></div>:<p>No agents or activity recorded yet.</p>}</section>
      {active&&<section className="sales-desk-card" aria-live="polite"><header><h2>{active.name} · Activity</h2><button onClick={()=>select('')}>Close</button></header>{active.events.length?active.events.map(e=><p className="sales-manager-event" key={e.kind+e.id}><strong>{e.kind} · {e.name}</strong><small>{new Date(e.time).toLocaleString()}</small><span>{e.text}</span></p>):<p>No activity in this period or callbacks due.</p>}</section>}
    </>}
  </section>
}

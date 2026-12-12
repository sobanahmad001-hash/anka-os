import SalesCallOutcome from './SalesCallOutcome.jsx'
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
    if (row.summary.split(' · ')[0] === 'Appointment booked' || row.details?.outcome === 'Appointment booked' || row.details?.rep_outcome === 'Appointment booked') owner.counts[2]++
    owner.events.push({id:row.id,kind:row.kind,time:row.occurred_at,name:row.contact.name,text:row.summary,details:row.details,media:row.sales_call_recordings?.media_url})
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

export default function SalesManagerDashboard({org,revision,managerId,view='today'}) {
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
        readPages(()=>supabase.from('sales_activities').select('id,author_id,kind,summary,details,occurred_at,sales_call_recordings(media_url),'+contact)
          .eq('contact.organization_id',org).gte('occurred_at',start.toISOString()).lt('occurred_at',end.toISOString())),
        readPages(()=>supabase.from('sales_tasks').select('id,assignee_id,title,due_at,'+contact)
          .eq('contact.organization_id',org).is('completed_at',null).lt('due_at',end.toISOString()))
      ])
      if (roster.error) throw roster.error
      if (current) setAgents(summarize([...roster.data,{agent_id:managerId,agent_name:'Me · Manager'}],activities,tasks))
    }
    load().catch(e=>{if(current)setError(e.message||'Unable to load team activity.')})
    return ()=>{current=false}
  },[org,revision,reload,days,managerId])
  const active=agents?.find(a=>a.id===selected)
  const events=(active?[active]:agents||[]).flatMap(a=>a.events.map(e=>({...e,agent:a.name}))).sort((a,b)=>b.time.localeCompare(a.time))
  const calls=events.filter(e=>e.kind==='Call')
  return <section className="sales-manager-overview" aria-label="Sales performance">
    <header>{view==='today'?<h2>Team performance</h2>:<select aria-label="Filter by agent" value={active?.id||''} onChange={e=>select(e.target.value)}><option value="">Whole team</option>{agents?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}<div><select aria-label="Reporting period" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select> <button onClick={()=>setReload(n=>n+1)}>Refresh</button></div></header>
    {error?<p role="alert">{error}</p>:!agents?<p role="status">Loading team performance…</p>:<>
      {view==='today'&&<><div className="sales-manager-metrics">{fields.map((label,i)=><div key={label}><span>{label}</span><strong>{agents.reduce((n,a)=>n+a.counts[i],0)}</strong><small>{['Logged calls in period','Open through today, including overdue','Booking outcomes logged in period'][i]}</small></div>)}</div>
      <section className="sales-desk-card"><h2>Agent activity</h2>{agents.length?<div style={{overflowX:'auto'}}><table><thead><tr><th>Agent</th>{fields.map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{agents.map(a=><tr key={a.id}><td><button aria-expanded={active?.id===a.id} onClick={()=>select(active?.id===a.id?'':a.id)}>{a.name} ›</button></td>{a.counts.map((n,i)=><td key={i}>{n}</td>)}</tr>)}</tbody></table></div>:<p>No agents or activity recorded yet.</p>}</section>
      </>}
      {view==='recordings'&&<section className="sales-desk-card"><h2>Call recordings</h2>
        <p>{active?.name||'Whole team'} · {calls.filter(c=>c.media).length} recordings across {calls.length} calls in this period</p>
        {!calls.length&&<p>Calls appear here once logged. Choose a longer period to check earlier calls.</p>}
        {calls.map(e=><div key={e.id} className="sales-manager-event"><strong>{e.name} · {e.agent}</strong><small>{new Date(e.time).toLocaleString()}</small><span>{e.text}</span><SalesCallOutcome activity={e}/>{e.media?<audio style={{maxWidth:'100%'}} controls preload="none" src={e.media}/>:<small>No linked audio received</small>}</div>)}
      </section>}
      {(view==='activity'||(view==='today'&&active))&&<section className="sales-desk-card" aria-live="polite"><header><h2>{active?.name||'Whole team'} · Activity</h2>{active&&<button onClick={()=>select('')}>{view==='today'?'Close':'Show all'}</button>}</header>{events.length?events.map(e=><p className="sales-manager-event" key={e.kind+e.id}><strong>{e.kind} · {e.name} · {e.agent}</strong><small>{new Date(e.time).toLocaleString()}</small><span>{e.text}</span><SalesCallOutcome activity={e}/>{e.media&&<audio style={{maxWidth:'100%'}} controls preload="none" src={e.media}/>}</p>):<p>No activity in this period or callbacks due.</p>}</section>}
    </>}
  </section>
}

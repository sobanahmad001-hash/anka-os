import {SalesAudio} from './SalesVoice.jsx'
import {callMetrics} from '../data/salesWork.js'
import {useEffect, useState} from 'react'
import {supabase} from '../lib/supabase'

const contact = 'contact:sales_records!record_id!inner(id,name,organization_id)'
const fields = ['Outbound attempts', 'Connected calls', 'Meeting acceptances']

async function readPages(makeQuery) {
  const rows = []
  for (let offset = 0; ; offset += 250) {
    const {data,error} = await makeQuery().order('id').range(offset,offset+249)
    if (error) throw error
    rows.push(...data)
    if (data.length < 250) return rows
  }
}

function summarize(roster, activities) {
  const agents = new Map(roster.map(a => [a.agent_id, {id:a.agent_id,name:a.agent_name,counts:[0,0,0],events:[]}]))
  function agent(id) {
    if (!agents.has(id)) agents.set(id,{id,name:'Other contributor · '+id.slice(0,8),counts:[0,0,0],events:[]})
    return agents.get(id)
  }
  for (const row of activities) {
    const owner = agent(row.author_id)
    const counts=callMetrics(row)
    const booking=counts[2]&&row.details.booked_by?agent(row.details.booked_by):owner
    owner.counts[0]+=counts[0]
    owner.counts[1]+=counts[1]
    booking.counts[2]+=counts[2]
    if(booking!==owner)booking.events.push({id:row.id,kind:'Booking credit',time:row.occurred_at,name:row.contact.name,text:row.summary})
    owner.events.push({id:row.id,kind:row.kind,time:row.occurred_at,name:row.contact.name,text:row.summary,media:row.sales_call_recordings?.media_url})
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
      const [roster,activities]=await Promise.all([
        supabase.rpc('sales_agent_totals',{org}),
        readPages(()=>supabase.from('sales_activities').select('id,author_id,kind,summary,details,occurred_at,sales_call_recordings(media_url),'+contact)
          .eq('contact.organization_id',org).gte('occurred_at',start.toISOString()).lt('occurred_at',end.toISOString()))
      ])
      if (roster.error) throw roster.error
      if (current) setAgents(summarize([...roster.data,{agent_id:managerId,agent_name:'Me · Manager'}],activities))
    }
    load().catch(e=>{if(current)setError(e.message||'Unable to load team activity.')})
    return ()=>{current=false}
  },[org,revision,reload,days,managerId])
  const active=agents?.find(a=>a.id===selected)
  const events=(active?[active]:agents||[]).flatMap(a=>a.events.map(e=>({...e,agent:a.name}))).sort((a,b)=>b.time.localeCompare(a.time))
  const calls=events.filter(e=>e.kind==='Call')
  return <section className="sales-manager-overview" aria-label="Sales performance">
    <small>Linked contact activity in local time. Open Manager for all Telnyx calls including Quick Dial.</small>
    <header>{view==='today'?<h2>Team performance</h2>:<select aria-label="Filter by agent" value={active?.id||''} onChange={e=>select(e.target.value)}><option value="">Whole team</option>{agents?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}<div><select aria-label="Reporting period" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select> <button onClick={()=>setReload(n=>n+1)}>Refresh</button></div></header>
    {error?<p role="alert">{error}</p>:!agents?<p role="status">Loading team performance…</p>:<>
      {view==='today'&&<><div className="sales-manager-metrics">{fields.map((label,i)=><div key={label}><span>{label}</span><strong>{agents.reduce((n,a)=>n+a.counts[i],0)}</strong><small>{['Known outbound direction only','Completed outbound with positive duration','Acceptance events credited to booking rep'][i]}</small></div>)}</div>
      <section className="sales-desk-card"><h2>Agent activity</h2>{agents.length?<div style={{overflowX:'auto'}}><table><thead><tr><th>Agent</th>{fields.map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{agents.map(a=><tr key={a.id}><td><button aria-expanded={active?.id===a.id} onClick={()=>select(active?.id===a.id?'':a.id)}>{a.name} ›</button></td>{a.counts.map((n,i)=><td key={i}>{n}</td>)}</tr>)}</tbody></table></div>:<p>No agents or activity recorded yet.</p>}</section>
      </>}
      {view==='recordings'&&<section className="sales-desk-card"><h2>Call recordings</h2>
        <p>{active?.name||'Whole team'} · {calls.filter(c=>c.media).length} recordings across {calls.length} calls in this period</p>
        {!calls.length&&<p>Calls appear here once logged. Choose a longer period to check earlier calls.</p>}
        {calls.map(e=><div key={e.id} className="sales-manager-event"><strong>{e.name} · {e.agent}</strong><small>{new Date(e.time).toLocaleString()}</small><span>{e.text}</span>{e.media?<SalesAudio key={e.media} src={e.media}/>:<small>No linked audio received</small>}</div>)}
      </section>}
      {(view==='activity'||(view==='today'&&active))&&<section className="sales-desk-card" aria-live="polite"><header><h2>{active?.name||'Whole team'} · Activity</h2>{active&&<button onClick={()=>select('')}>{view==='today'?'Close':'Show all'}</button>}</header>{events.length?events.map(e=><p className="sales-manager-event" key={e.kind+e.id}><strong>{e.kind} · {e.name} · {e.agent}</strong><small>{new Date(e.time).toLocaleString()}</small><span>{e.text}</span>{e.media&&<SalesAudio key={e.media} src={e.media}/>}</p>):<p>No activity in this period.</p>}</section>}
    </>}
  </section>
}

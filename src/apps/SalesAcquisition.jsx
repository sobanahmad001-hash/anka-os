import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {Discovery,ExtraLeadRequests} from './SalesLeadDiscovery.jsx'
import './acquisition.css'

const defaults = {
  enabled: false, batch_id: '', city: '', sector: 'HVAC', timezone: 'America/Chicago',
  weekdays: [1,2,3,4,5], normal_limit: 20, interest_threshold: 20, reduced_limit: 10
}
const dayNames = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']

async function rpc(name, args) {
  const {data, error} = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

function AgentPolicy({org, agent, batches, saved}) {
  const [policy, setPolicy] = useState({...defaults, ...agent.policy,normal_limit:20,state:agent.policy?.generation_state||'',generation_enabled:agent.policy?.generation_enabled||false})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  function edit(key, value) {
    setPolicy(current => ({...current, [key]: value}))
    setMessage('')
  }
  async function save(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await rpc('sales_generation_configure', {org, agent:agent.id, policy})
      saved({...policy,generation_state:policy.state})
      setMessage(policy.enabled ? 'Allowance enabled.' : 'Allowance paused.')
    } catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }
  return <form onSubmit={save} className="acquisition-form">
    <label>Optional approved source batch<select value={policy.batch_id} onChange={e=>edit('batch_id',e.target.value)}>
      <option value="">No approved inventory batch</option>{batches.map(b=><option key={b.batch} value={b.batch}>{b.label} · {b.total} rows</option>)}
    </select></label>
    <label>Industry<select value={policy.sector} onChange={e=>edit('sector',e.target.value)}>
      <option>HVAC</option><option>U.S. Real Estate</option></select></label>
    <label>US state (two-letter code)<input required maxLength={2} pattern="[A-Z]{2}" value={policy.state} onChange={e=>edit('state',e.target.value.toUpperCase())}/></label>
    <label>Dialing city<input required maxLength={80} value={policy.city} onChange={e=>edit('city',e.target.value)}/></label>
    <label>Time zone<input required value={policy.timezone} onChange={e=>edit('timezone',e.target.value)}/></label>
    <fieldset><legend>Working days</legend><div className="acquisition-days">{dayNames.map((d,i)=><label key={d}>
      <input type="checkbox" checked={policy.weekdays.includes(i+1)} onChange={e=>edit('weekdays',e.target.checked ?
        [...policy.weekdays,i+1] : policy.weekdays.filter(n=>n!==i+1))}/>{d}</label>)}</div></fieldset>
    {[['interest_threshold','Active interested contacts before reduction',1,1000],
      ['reduced_limit','Reduced daily allowance',0,policy.normal_limit]].map(([key,label,min,max])=><label key={key}>{label}
      <input type="number" min={min} max={max} required value={policy[key]} onChange={e=>edit(key,e.target.value)}/></label>)}
    <label><input type="checkbox" checked={policy.enabled} onChange={e=>edit('enabled',e.target.checked)}/> Enable daily lead allowance (20 leads)</label>
    <label><input type="checkbox" checked={policy.generation_enabled} onChange={e=>edit('generation_enabled',e.target.checked)}/> Allow fresh Apify searches in this territory · $0.12 maximum per agent per UTC day</label>
    <div><button disabled={busy||!policy.weekdays.length}>Save allowance</button> <span role="status">{message}</span></div>
  </form>
}

export function AcquisitionTeam({org}) {
  const [team,setTeam] = useState(null)
  const [selected,setSelected] = useState('')
  const [error,setError] = useState('')
  useEffect(()=>{
    let active = true
    rpc('sales_acquisition_team',{org}).then(data=>{if(active)setTeam(data)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[org])
  const agent = team?.agents.find(a=>a.id===selected)
  return <section className="sales-desk-card"><h2>Lead allowances</h2>
    <p>Assign an industry and dialing territory. Each agent can generate up to 20 callable leads per working day. Extra leads require manager approval.</p>
    {error && <p role="alert">{error}</p>}
    {team && <label>Sales agent <select value={selected} onChange={e=>setSelected(e.target.value)}>
      <option value="">Choose an agent</option>{team.agents.map(a=><option key={a.id} value={a.id}>{a.label} · {a.policy?.enabled?'Enabled':'Paused'}</option>)}
    </select></label>}
    <ExtraLeadRequests org={org}/>
    {agent && <AgentPolicy key={agent.id} org={org} agent={agent} batches={team.batches}
      saved={policy=>setTeam(current=>({...current,agents:current.agents.map(a=>a.id===selected?{...a,policy}:a)}))}/>}
  </section>
}

export function AcquisitionDay({org, actor, revision, onClaim}) {
  const [status,setStatus] = useState(null)
  const [count,setCount] = useState(1)
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [queue,setQueue] = useState([])
  const mounted = useRef(false)
  const processing = useRef(false)
  const key = 'sales-acquisition:'+org+':'+actor
  useEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  useEffect(()=>{
    let active=true
    Promise.all([rpc('sales_acquisition_status',{org}),rpc('sales_acquisition_web_queue',{org})]).then(([s,q])=>{
      if(active){setStatus(s);setQueue(q)}
    }).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[org,actor,revision])
  async function briefs(ids) {
    let saved=0, review=0
    for (const contact of ids) {
      if (!mounted.current) break
      const {data,error}=await supabase.functions.invoke('sales-web-audit',{body:{action:'run',method:'site',contact}})
      if (error) throw new Error('Website checks paused. Your contacts and call tasks are saved. Resume when ready.')
      if (data?.outcome==='complete'||data?.report?.pitch) saved++
      else review++
    }
    if (mounted.current) {
      setQueue(await rpc('sales_acquisition_web_queue',{org}))
      return 'Website checks: '+saved+' with results, '+review+' pending or needing review.'
    }
    return ''
  }
  async function request(event) {
    event.preventDefault()
    if(processing.current)return
    processing.current=true
    setBusy(true)
    let completed=''
    try {
      const previous=sessionStorage.getItem(key)
      const operation=previous ? JSON.parse(previous) : {request_id:crypto.randomUUID(),quantity:Number(count)}
      sessionStorage.setItem(key,JSON.stringify(operation))
      const result=await rpc('sales_acquisition_claim',{org,...operation})
      sessionStorage.removeItem(key)
      completed=result.claimed+' of '+result.requested+' contacts added.'
      if(result.claimed<result.available_before) completed+=' Approved inventory ran short.'
      setMessage(completed)
      setStatus(await rpc('sales_acquisition_status',{org}))
      onClaim()
      if(result.claimed){
        const ids=await rpc('sales_acquisition_web_queue',{org})
        if(ids.length && mounted.current) setMessage(completed+' '+await briefs(ids))
      }
    } catch(e){if(mounted.current)setMessage([completed,e.message].filter(Boolean).join(' '))}
    finally {processing.current=false;if(mounted.current)setBusy(false)}
  }
  async function resume(){
    if(processing.current)return
    processing.current=true;setBusy(true)
    try {setMessage(await briefs(queue))}
    catch(e){setMessage(e.message)}
    finally {processing.current=false;if(mounted.current)setBusy(false)}
  }
  return <section className="sales-desk-card"><h2>Get new leads</h2>
    {status && <Discovery key={actor} org={org} status={status} refresh={async()=>{setStatus(await rpc('sales_acquisition_status',{org}));onClaim()}}/>}
    {status?.enabled ? <><p><strong>{status.remaining} remaining in today’s allowance</strong> · {status.claimed} claimed · {status.interested} interested in follow-up</p>
      <p>{status.city} · {status.sector} · daily limit {status.allowance} ({status.timezone})</p>
      <form onSubmit={request}><label>Contacts to claim <input type="number" min="1" max={Math.max(1,status.remaining)} required value={count} onChange={e=>setCount(e.target.value)}/></label>
        <button disabled={busy||!status.remaining}>Claim reviewed leads</button></form></> :
      status && <p>Your manager can enable a lead allowance from Team. You can still add contacts to your directory.</p>}
    {queue.length>0 && <button disabled={busy} onClick={resume}>Resume website checks ({queue.length})</button>}
    <p role="status">{busy?'Working… ':''}{message}</p>
  </section>
}

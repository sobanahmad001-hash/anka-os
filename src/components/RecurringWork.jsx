import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './recurringWork.css'

const label={active:'Active',attention:'Check required',completed:'Completed',paused:'Paused',weekly:'Weekly',monthly:'Monthly',period:'Retainer period',
  pause:'Pause',resume:'Resume',renew:'Renew',skip:'Skip cycle',cancel:'End schedule',enable:'Enable',blocked:'Blocked',created:'Work created'}
const date=value=>new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'})

function Schedule({job,save,busy}){
  const [cycles,setCycles]=useState(1)
  const complete=job.status==='completed'
  const actions=complete?['renew','cancel']:job.status==='active'?['pause','skip','cancel']:['resume','skip','cancel']
  function act(action){
    const input={id:job.id,revision:job.revision}
    if(action==='renew') input.cycles=cycles
    if(['resume','renew'].includes(action))input.consent=true
    const message={
      resume:'Authorize '+job.remaining+' remaining cycles under your manager access, starting '+job.next_day+'?',
      renew:'Authorize '+cycles+' additional cycles under your manager access, starting '+job.next_day+'?',
      skip:'Skip '+job.next_day+' permanently? This uses one authorized cycle and leaves further cycles paused.',
      cancel:'End this schedule? Existing work will remain.',
      pause:'Pause future work for this schedule?',
    }
    if(window.confirm(message[action]))save(action,input)
  }
  return <article className="rw-card">
    <div className="rw-line">
      <strong>{job.title}{job.size>1?' + '+(job.size-1):''}</strong>
      <span className="tw-state" data-tone={job.alert?'warning':undefined}>{label[job.status]}</span>
    </div>
    <small>{label[job.cadence]} · {job.remaining} left · {complete?'Renew from':'Next'} {job.next_day} · {job.zone}</small>
    {job.alert&&<div className="rw-alert" role="status">{job.alert}</div>}
    {job.expired&&<small>{complete?'End this schedule and choose a new start.':'Skip the expired cycle to move the next date forward.'}</small>}
    <div className="rw-line">
      {complete&&!job.expired&&<label>Cycles <input type="number" value={cycles} min={1} max={24} onChange={e=>setCycles(Number(e.target.value))}/></label>}
      {actions.map(action=><button key={action} type="button" className="workspace-button"
        disabled={busy||(action==='resume'&&job.expired)||(action==='renew'&&(job.expired||cycles<1||cycles>24||!Number.isInteger(cycles)))}
        onClick={()=>act(action)}>{label[action]}</button>)}
    </div>
    <details><summary>Recent activity</summary>
      <ol>{job.history.map((h,i)=><li key={i}>{label[h.event]||h.event} · {date(h.occurred_at)}
        {h.cycle&&<small> · Cycle {h.cycle}</small>}
        {h.note&&<div>{h.note}</div>}
        {h.receipt&&<small className="rw-receipt">Work receipt {h.receipt}</small>}</li>)}</ol>
    </details>
  </article>
}

function NewSchedule({templates,save,busy}){
  const [template,pick]=useState('')
  const [cadence,setCadence]=useState('weekly')
  const [cycles,setCycles]=useState(1)
  const [first,setFirst]=useState('')
  const [consent,confirm]=useState(false)
  const selected=templates.find(t=>t.id===template)
  const retainer=Boolean(selected?.period_start)
  function submit(e){
    e.preventDefault()
    if(!selected||!consent||busy)return
    save('enable',{template,first,cadence,cycles,consent})
  }
  if(!templates.length)return <small>Save a plan with tasks or calendar activities to start a schedule. Only the original plan can be used.</small>
  return <form className="rw-card" onSubmit={submit}>
    <label>Repeat saved work
      <select value={selected?.id||''} onChange={e=>{
        const chosen=templates.find(t=>t.id===e.target.value)
        pick(e.target.value);setFirst(chosen?.earliest||'');confirm(false)
      }}>
        <option value="">Choose a plan</option>
        {templates.map(t=><option value={t.id} key={t.id}>{t.items[0]?.title} · {t.items.length} items · {t.period_start||t.items[0]?.due}</option>)}
      </select>
    </label>
    {selected&&<>
      <div>{selected.objective}</div>
      <ol>{selected.items.map((item,i)=><li key={i}>{item.title} · {item.owner}
        <small> · Original deadline {item.due}{item.activity&&' · Activity '+item.activity}</small></li>)}</ol>
      <div className="rw-line">
        {retainer?<small>Follows {selected.period_start} – {selected.period_end}. The next period must start the following day.</small>:
          <label>Repeat<select value={cadence} onChange={e=>{setCadence(e.target.value);confirm(false)}}>
            <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
          </select></label>}
        <label>First cycle<input type="date" required readOnly={retainer} min={selected.earliest} value={first}
          onChange={e=>{setFirst(e.target.value);confirm(false)}}/></label>
        <label>Cycles<input type="number" min={1} max={24} required value={cycles} onChange={e=>{setCycles(Number(e.target.value));confirm(false)}}/></label>
      </div>
      <small>Starts at midnight in {selected.zone}. Deadlines keep their original offsets and move to the last day of shorter cycles. Page inventory, tracking IDs and approvals stay with the original work.</small>
      <label className="rw-consent"><input type="checkbox" checked={consent} required onChange={e=>confirm(e.target.checked)}/>
        Authorize {cycles*selected.items.length} new assignments over {cycles} cycles using my current project authority. Each cycle rechecks access.</label>
      <button className="workspace-button" disabled={busy||!consent} type="submit">Enable schedule</button>
    </>}
  </form>
}

function Recurrence({projectId,refresh}){
  const [data,setData]=useState(null)
  const [error,fail]=useState('')
  const [busy,spin]=useState(false)
  const [message,report]=useState('')
  const prior=useRef(null),lock=useRef(false),alive=useRef(false),sequence=useRef(0)
  const read=useCallback(async()=>{
    const key=++sequence.current
    try{
      const response=await supabase.rpc('sphere_recurrence',{p_project:projectId})
      if(!alive.current||key!==sequence.current)return
      if(response.error)throw response.error
      setData(response.data);fail('')
    }catch(e){
      if(alive.current&&key===sequence.current){setData(null);fail(e.message||'Schedules unavailable.')}
    }
  },[projectId])
  useEffect(()=>{
    alive.current=true
    read()
    const update=()=>{if(!document.hidden&&!lock.current)read()}
    const timer=setInterval(update,300000)
    window.addEventListener('focus',update)
    return ()=>{alive.current=false;clearInterval(timer);window.removeEventListener('focus',update)}
  },[read])
  async function save(action,input){
    if(lock.current)return
    lock.current=true;spin(true);fail('');report('')
    const signature=JSON.stringify([action,input])
    try{
      if(prior.current?.signature!==signature)prior.current={signature,id:crypto.randomUUID()}
      const result=await supabase.rpc('sphere_recurrence',{p_project:projectId,p_action:action,p_input:input,p_request:prior.current.id})
      if(result.error)throw result.error
      prior.current=null
      if(alive.current){report('Schedule updated.');await read();refresh?.()}
    }catch(e){if(alive.current)fail(e.message||'Check the schedule before retrying.')}
    finally{lock.current=false;if(alive.current)spin(false)}
  }
  const attention=data?.schedules.filter(j=>j.alert).length
  return <details className="rw-panel">
    <summary>Recurring work {attention>0&&<span className="tw-state" data-tone="warning">{attention} to review</span>}
      {data?.offline&&data.schedules.length>0&&<span className="tw-state" data-tone="warning">Check runner</span>}
      {error&&!data&&<small> · Unavailable</small>}</summary>
    <div className="rw-line">
      <small>{data?.last_tick?'Last scheduler check '+date(data.last_tick):'Waiting for scheduler check'}</small>
      <button type="button" className="workspace-button" disabled={busy} onClick={read}>Refresh</button>
    </div>
    {error&&<div role="alert">{error}</div>}
    {message&&<div role="status">{message}</div>}
    {data&&<>
      {data.offline&&<div className="rw-alert">No scheduler check in the past 40 minutes. Ask an administrator to inspect the scheduled job.</div>}
      <small>Generate tasks and calendar activities only. Existing publishing and approval controls still apply.</small>
      {data.schedules.map(job=><Schedule key={job.id} {...{job,save,busy}}/>)}
      <NewSchedule key={data.templates.map(t=>t.id).join('/')} templates={data.templates} save={save} busy={busy}/>
    </>}
  </details>
}

export default function RecurringWork({project,refresh}){
  if(!project?.project_id)return null
  return <Recurrence key={project.project_id} projectId={project.project_id} refresh={refresh}/>
}

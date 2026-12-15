import {createElement,useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

const currency = n => '$'+(Number(n||0)/1000000).toFixed(6).replace(/0{1,4}$/,'')
const date = value => value?new Date(value).toLocaleString():'Not checked yet'
const label={queued:'Waiting for worker',claimed:'Preparing',unknown:'Reconcile charge',blocked:'Preflight blocked',saved:'Saved as draft',invalid:'Manual review required',stale:'Source changed'}
const button='workspace-button disabled:opacity-50'
const field='block w-full mt-1 rounded border bg-transparent p-2'

async function command(p_project,p_action='list',p_input={}){
  const {data,error}=await supabase.rpc('sphere_prepare',{p_project,p_action,p_input})
  if(error)throw Error(error.message)
  return data
}

function Preparation({id,refresh}){
  const [state,set]=useState(null)
  const [busy,lock]=useState(false)
  const [error,fail]=useState('')
  const [model,select]=useState('')
  const [limit,cap]=useState('')
  const [days,expire]=useState('')
  useEffect(()=>{
    let live=true
    command(id).then(data=>{if(live)set(data)}).catch(e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[id])
  const policy=state?.policy
  const chosen=state?.models?.find(m=>m.id===model)
  async function run(action,input,confirmation){
    if(busy||(confirmation&&!window.confirm(confirmation)))return
    lock(true);fail('')
    try{
      set(await command(id,action,input))
      if(action==='enable'){select('');cap('');expire('')}
      if(action==='list')refresh?.()
    }catch(e){fail(e.message)}
    finally{lock(false)}
  }
  return <fieldset disabled={busy} className="space-y-3 min-w-0 border-t pt-3">
    <div className="flex gap-3 items-center justify-between flex-wrap">
      <strong>{policy?(policy.valid?'Authorized':'Paused by prerequisite'):'Off'}</strong>
      <button className={button} type="button" onClick={()=>run('list',{})}>Refresh jobs</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {!state&&!error&&<p role="status">Checking project access…</p>}
    {state&&<>
      <p>One first draft per new, assigned page, activity or task, including new recurring assignments. Uses this project’s approved guidelines, plan objectives, exclusions and brief. Existing drafts and blocked work are skipped. A person must review each draft.</p>
      {!state.brand&&<p>Approve general brand guidelines before enabling preparation.</p>}
      {!state.models.length&&<p>A verified automatic text model is required.</p>}
      {policy?<section className="space-y-2">
        <p>Spent and reserved <strong>{currency(state.spent)} of {currency(policy.cap)}</strong> · Expires {date(policy.expires)}</p>
        <p>Last check · {date(policy.checked)}</p>
        {policy.issue&&<p role="status">{policy.issue}</p>}
        {Date.now()-Date.parse(policy.checked||policy.starts)>25*60*1000&&<p role="alert">Scheduler check overdue. Ask an administrator to inspect the job.</p>}
        <button className={button} type="button" onClick={()=>run('pause',{id:policy.id},
          'Stop new preparation? Already claimed work may still incur a charge. Only the owner can authorize a new allowance.')}>Stop preparation</button>
      </section>:state.owner?<div className="space-y-3">
        <p>Automatic requests use your account and organization budget. The total is a single allowance with no renewal. Uncertain charges hold the full reservation. No publication, scheduling or email is authorized.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>Text model<select className={field} value={model} onChange={e=>select(e.target.value)}>
            <option value="">Select model</option>{state.models.map(m=><option key={m.id} value={m.id}>{m.model}</option>)}
          </select></label>
          <label>Total USD<input className={field} min="0.01" max="100" step="0.01" type="number" value={limit} onChange={e=>cap(e.target.value)}/></label>
          <label>Days<input className={field} min="1" max="30" step="1" type="number" value={days} onChange={e=>expire(e.target.value)}/></label>
        </div>
        <button className={button} type="button" disabled={!state.brand||!chosen||!/^\d+(\.\d{1,2})?$/.test(limit)||Number(limit)<0.01||Number(limit)>100||!Number.isInteger(Number(days))||Number(days)<1||Number(days)>30}
          onClick={()=>run('enable',{brand:state.brand,model,cap:Math.round(Number(limit)*1000000),days:Number(days)},
            'Authorize up to $'+limit+' total on '+chosen.model+' for '+days+' day(s) for new assignments in this project? Drafts will be attributed to your account.')}>
          Authorize paid preparation
        </button>
      </div>:<p>Only the system owner can authorize a project allowance.</p>}
      <h4>Recent preparation</h4>
      {!state.jobs.length&&<p>No jobs recorded for this project.</p>}
      {state.jobs.map(job=><details key={job.id} className="rounded border p-3 break-words">
        <summary>{job.title} · {label[job.state]} · {currency(job.cost??job.ceiling)}</summary>
        <p>{job.reason}</p>
        {job.checks?.map((check,i)=><p key={i}>{check}</p>)}
        <p>Updated {date(job.updated)}</p>
        <dl className="text-xs break-all">{Object.entries({'Job':job.id,'Plan':job.plan,'Brand version':job.brand_version,'Source':job.source_id,'Draft version':job.version_id,'AI run':job.run_id,'Dispatch claim':job.claim_id}).filter(([,value])=>value).map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {state.owner&&policy?.valid&&job.state==='blocked'&&job.policy_id===policy.id&&
          <button className={button} type="button" onClick={()=>run('retry',{id:job.id},'Recheck this unclaimed job and prepare it using the remaining allowance if eligible?')}>Retry preflight</button>}
      </details>)}
    </>}
  </fieldset>
}

export default function AutoPrepare({project,refresh}){
  const [open,toggle]=useState(false)
  const id=project?.project_id||project?.id
  if(!id)return null
  return <details className="workspace-card p-4 my-3" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Automatic first drafts · {project.project_name||project.name}</summary>
    {open&&createElement(Preparation,{key:id,id,refresh})}
  </details>
}

import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './outcomeReview.css'

const date=value=>value?new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Unavailable'
const fields=form=>Object.fromEntries(new FormData(form))
const human=value=>value?.replaceAll('_',' ')
const button='workspace-button'

function workLink(project,work) {
  const url=new URL(window.location.href)
  url.searchParams.set('teamRole','manager')
  url.searchParams.set('teamView','Overview')
  url.searchParams.set('teamWork',['manager',project,work.kind,work.source].join('/'))
  return url.href
}

function Health({data,busy,send}) {
  const current=item=>item.state==='healthy'&&item.read&&Date.parse(item.fresh_until)>Date.now()
  return <section>
    <h3>Reporting sources</h3>
    <p>{data.sources.filter(current).length} of {data.sources.length} sources current. Missing or stale results are unconfirmed. A blank report does not imply zero activity.</p>
    {!data.sources.length&&<p>No reporting binding. The organization administrator needs to connect a resource and verify its first read.</p>}
    {data.sources.map(item=><article key={item.id}>
      <div className="or-line"><strong>{human(item.kind)} · {item.resource}</strong>
        <span className="tw-state" data-tone={current(item)?'success':'warning'}>{current(item)?'Current':item.state==='healthy'?'Refresh needed':human(item.state)}</span></div>
      <p>Last successful read · {date(item.read)}<br/>Fresh until · {date(item.fresh_until)}</p>
      {!current(item)&&<p>Refresh owner · {data.managers?.find(o=>o.id===item.owner)?.name||'Project manager'} · Confirm a new successful read before reporting results.</p>}
      {item.retry&&<p>Retry · {date(item.retry)}</p>}
      {item.advice&&<><p>{item.advice}</p>
        <form key={item.owner} onSubmit={e=>{
          e.preventDefault()
          send('assign',{binding:item.id,owner:fields(e.currentTarget).owner})
        }}>
          <label>Follow-up owner<select name="owner" defaultValue={item.owner} required>
            {data.managers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
          <button type="submit" className={button} disabled={busy}>Assign follow-up</button>
        </form></>}
    </article>)}
  </section>
}

function Capacity({data,send,busy}) {
  const settings=data.estimates
  return <details><summary>Capacity and estimated margin · {data.month.slice(0,7)} UTC</summary>
    <div className="or-totals">
      <span>Logged hours<strong>{data.logged??'Unavailable'}</strong></span>
      <span>Hours remaining<strong>{data.remaining??'Unavailable'}</strong></span>
      <span>Cost to date<strong>{data.cost==null?'Unavailable':settings.currency+' '+data.cost}</strong></span>
      <span>Margin to date<strong>{data.margin==null?'Unavailable':data.margin+'%'}</strong></span>
    </div>
    <p>Uses closed project time logs started this month, your blended hourly cost and direct costs. A negative balance means the team has exceeded its allocation. Missing hours leave the estimate open.</p>
    <form key={data.month} onSubmit={e=>{e.preventDefault();send('capacity',{period:data.month,...fields(e.currentTarget)})}}>
      <label>Currency<input name="currency" maxLength={3} pattern="[A-Z]{3}" required placeholder="USD" defaultValue={settings?.currency}/></label>
      {[['hours','Hours allocated'],['rate','Cost per hour'],['direct','Other costs to date'],['fee','Monthly fee']].map(([name,label])=>
        <label key={name}>{label}<input name={name} type="number" step=".01" min={name==='hours'?0.01:0} required defaultValue={settings?.[name]}/></label>)}
      <button type="submit" className={button} disabled={busy}>Save monthly estimates</button>
    </form>
  </details>
}

function Review({release,data,send,busy}) {
  const [observation,choose]=useState('')
  const metric=release.observations.find(item=>item.id===observation)
  const decision=data.reviews.find(entry=>entry.release.proof===release.proof)
  return <details>
    <summary>{release.title} · {decision?decision.decision:release.review_date?'Review '+release.review_date:'Review pending'}</summary>
    <p>{release.objective} {release.conversion&&' · '+release.conversion}</p>
    <p>Verified release · {date(release.released)}<br/>Campaign · {release.campaign||'Unlinked'} · Creative · {release.creative||'Unlinked'}</p>
    <p>{release.sales?release.sales.contacts+' linked contacts · '+release.sales.meetings+' with a meeting logged':'Sales attribution unavailable'}</p>
    <details><summary>Attribution identifiers</summary>
      <p>Tracking link · {release.link||'Unavailable'}</p>
      <p>Team-visible Sales contacts match both fields below. A matching record identifies a linked contact, without proving the campaign caused the inquiry.</p>
      <code>sphere_project_id = {data.projectId}<br/>sphere_release_id = {release.proof}</code>
    </details>
    <form onSubmit={e=>{
      e.preventDefault()
      const {work,...input}=fields(e.currentTarget)
      const [next_kind,next_source]=work.split('/')
      send('review',{...input,proof:release.proof,next_kind,next_source})
    }}>
      <label className="or-wide">Matched performance observation
        <select name="observation" value={metric?.id||''} onChange={e=>choose(e.target.value)}>
          <option value="">No usable metric · inconclusive only</option>
          {release.observations.map(x=><option key={x.id} value={x.id}>{x.metric_label} · {x.metric_value} {x.unit} · {x.period_start} – {x.period_end}</option>)}
        </select>
      </label>
      {metric&&<p className="or-wide">Match · {metric.attribution} · Fresh until {date(metric.fresh_until)}</p>}
      {metric&&['baseline','target'].map(key=><label key={key}>{key==='baseline'?'Baseline':'Target'} ({metric.unit})<input type="number" step="any" name={key}/></label>)}
      <label>Decision<select key={metric?.id||'none'} name="decision">
        <option value="inconclusive">Inconclusive</option>
        {metric&&['continue','revise','monitor','stop'].map(k=><option key={k} value={k}>{k}</option>)}
      </select></label>
      <label className="or-wide">Conclusion<textarea name="reason" maxLength={1200} required rows={2}/></label>
      <label className="or-wide">Next action<input name="next" required maxLength={300}/></label>
      <label className="or-wide">Assigned follow-up<select name="work" required>
        <option value="">Select an open assignment</option>
        {data.work.map(w=><option key={w.kind+w.source} value={w.kind+'/'+w.source}>{w.title} · {w.owner} · {w.due}</option>)}
      </select></label>
      {!data.work.length&&<p className="or-wide">Add a dated assignment with a writer in Projects before recording a decision.</p>}
      <button className={button} disabled={busy||!data.work.length}>Record review</button>
    </form>
  </details>
}

function Panel({project,refresh}) {
  const [cycle,reload]=useState(0)
  const [data,set]=useState(null)
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const [notice,report]=useState('')
  const pending=useRef(null),lock=useRef(false)
  const id=project.project_id
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      const result=await supabase.rpc('sphere_results',{p_project:id}).abortSignal(controller.signal)
      if(controller.signal.aborted)return
      if(result.error||!Array.isArray(result.data?.sources))throw Error('Reporting unavailable. Check project access and retry.')
      set({...result.data,projectId:id})
    }
    load().catch(e=>{if(!controller.signal.aborted){set(null);fail(e.message)}})
    return ()=>controller.abort()
  },[id,cycle])
  async function send(action,input){
    if(lock.current)return
    lock.current=true;wait(true);fail('');report('')
    try {
      const key=JSON.stringify([id,action,input])
      if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()}
      const result=await supabase.rpc('sphere_results',{p_project:id,p_action:action,p_request:pending.current.id,p_input:input})
      if(result.error)throw result.error
      pending.current=null
      report(action==='review'?'Review saved with its follow-up.':'Saved.')
      reload(n=>n+1)
      if(action==='review')refresh?.()
    } catch(e){fail(e.message||'Check the saved result before retrying.')}
    finally {lock.current=false;wait(false)}
  }
  return <section className="outcome-review workspace-card" aria-label={'Outcomes · '+project.project_name}>
    <div className="or-line">
      <h2>{project.project_name}</h2>
      <button type="button" className={button} disabled={busy} onClick={()=>{fail('');report('');reload(n=>n+1)}}>Check again</button>
    </div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!data&&!error&&<p role="status">Checking reporting sources…</p>}
    {data&&<>
      <Health data={data} send={send} busy={busy}/>
      <Capacity data={data} send={send} busy={busy}/>
      <h3>Outcome reviews · {data.releases.length} verified</h3>
      {!data.releases.length&&<p>No verified public release is ready for measurement.</p>}
      {data.releases.map(item=><Review key={item.proof} release={item} data={data} send={send} busy={busy}/>)}
      {data.reviews.length>0&&<details><summary>Recent decisions · {data.reviews.length}</summary>
        {data.reviews.map(x=><article key={x.id}>
          <strong>{x.release.title} · {x.decision}</strong>
          <p>{date(x.at)} · {x.metric?x.metric.metric_label+' '+x.metric.metric_value+' '+x.metric.unit:'No attributable observation'}</p>
          {x.metric&&<p>Baseline · {x.baseline??'Unset'} · Target · {x.target??'Unset'}</p>}
          <p>{x.reason}</p>
          <p>{x.next} · <a className="underline" href={workLink(id,x.work)}>{x.work.title}</a> · {x.work.owner} · {x.work.due}</p>
        </article>)}
      </details>}
    </>}
  </section>
}

export default function OutcomeReview(props){
  return <Panel key={props.project.project_id} {...props}/>
}

import EmailHandoff from './EmailHandoff.jsx'
import {useEffect,useRef,useState} from 'react'
import DesignSourceAssignment from './DesignSourceAssignment.jsx'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {creativeAssetsHref} from '../data/creativeWorkLinks.js'
import {activityCreativeHref,deliveryLabel,localDeliveryTime} from '../data/marketingDestinationDelivery.js'

export default function MarketingDestinationPanel(props){
  const {channel,title,projectId,recordKind,recordId,onChanged}=props
  if(channel==='email')return <EmailHandoff key={[projectId,recordKind,recordId].join('/')}
    row={{project:{project_id:projectId},kind:recordKind,sourceId:recordId,title}} refresh={onChanged}/>
  return <OtherDestinations {...props}/>
}

function OtherDestinations({organizationId,projectId,recordKind,recordId,platform,initialOpen=false,onChanged,onBriefSaved}){
  const [open,setOpen]=useState(initialOpen),[snapshot,setSnapshot]=useState(null),[refresh,setRefresh]=useState(0)
  const [draft,setDraft]=useState(null),[proof,setProof]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const alive=useRef(true), flight=useRef(false), retry=useRef(null)
  const scope={p_org:organizationId,p_project:projectId,p_kind:recordKind,p_card:recordId}
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  useEffect(()=>{
    if(!open)return
    let current=true
    supabase.rpc('marketing_destination_state',scope).then(({data,error:problem})=>{
      if(!current)return
      if(problem||data?.project_id!==projectId||data?.record_id!==recordId){setError('Delivery details could not be loaded.');setSnapshot(null)}
      else {setSnapshot(data);setError('')}
    }).catch(()=>{if(current){setSnapshot(null);setError('Delivery details could not be loaded.')}})
    return()=>{current=false}
  },[open,organizationId,projectId,recordKind,recordId,refresh])
  async function run(fn) {
    if(flight.current)return
    flight.current=true;setBusy(true);setError('');setNotice('')
    try {await fn();if(alive.current)onChanged?.()}catch(e){if(alive.current)setError(e.message||'Reopen the delivery and try again.')}
    finally {flight.current=false;if(alive.current)setBusy(false)}
  }
  function start(row) {
    setProof(null);setError('')
    setDraft(row?{id:row.id,revision:row.revision,destination:row.destination,mode:row.mode,
      caption:row.caption,page_id:row.facebook_page_id||'',creative_link_id:row.creative_link_id||'',timezone:row.timezone,local_time:localDeliveryTime(row.due_at,row.timezone)}:
      {id:crypto.randomUUID(),revision:0,destination:platform||'',mode:'manual',caption:'',creative_link_id:snapshot.creatives.length===1?snapshot.creatives[0].id:'',
        timezone:snapshot.timezone||'UTC',local_time:(snapshot.date||localDeliveryTime(Date.now(),snapshot.timezone||'UTC').slice(0,10))+'T09:00'})
  }
  async function save(row,input){
    const payload={...scope,p_id:row.id,p_revision:row.revision,p_input:input}
    const digest=JSON.stringify(payload)
    if(retry.current?.digest!==digest)retry.current={digest,id:crypto.randomUUID()}
    const {data,error}=await supabase.rpc('save_marketing_destination',{...payload,p_request:retry.current.id})
    if(error)throw Error(error.message)
    if(data?.id!==row.id||data.project_id!==projectId||data.record_id!==recordId)throw Error('Delivery receipt did not match this entry.')
    retry.current=null
    return data
  }
  async function provider(action,extra={}) {
    const {data,error}=await supabase.functions.invoke('marketing-delivery',{body:{action,org:organizationId,project:projectId,kind:recordKind,card:recordId,...extra}})
    if(error) {
      let message
      try {message=(await error.context.json()).error}catch{/* The provider outcome is checked on reload. */}
      throw Error(message||'Publishing service unavailable. Check the delivery before retrying.')
    }
    return data
  }
  async function submitDraft(e) {
    e.preventDefault()
    await run(async()=>{
      const row=await save(draft,{action:'plan',destination:draft.destination,mode:draft.mode,caption:draft.caption,creative_link_id:draft.creative_link_id||null,
        local_time:draft.local_time,timezone:draft.timezone,page_id:draft.mode==='automatic'?snapshot.account?.page_id:(draft.mode==='review'&&draft.page_id||null)})
      if(alive.current){setDraft(null);setRefresh(n=>n+1);setNotice('Delivery saved.')}
      if(alive.current&&draft.mode==='automatic')await schedule(row)
    })
  }
  async function schedule(row){
      try {
        const result=await provider('schedule',{id:row.id,revision:row.revision})
        if(alive.current)setNotice(result.state==='scheduled'?'Facebook accepted the schedule.':result.state==='submitted'?'Facebook accepted the post. Check its published link.':result.state==='planned'?'Facebook did not accept the submission. Review the time, media and Page connection.':'Check the original submission on Facebook before taking further action.')
      }finally{if(alive.current)setRefresh(n=>n+1)}
  }
  const change=(name,value)=>setDraft(d=>({...d,[name]:value}))
  return <section className="marketing-delivery-panel" aria-label="Calendar delivery">
    <DesignSourceAssignment projectId={projectId} kind={recordKind} sourceId={recordId} teamCalendar onBriefSaved={onBriefSaved}/>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>Destinations &amp; delivery</button>
    {open&&<><h4>Destinations</h4>{error&&<p role="alert">{error} <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Reload</button></p>}
    {!snapshot&&!error&&<p role="status">Loading destinations…</p>}{notice&&<p role="status">{notice}</p>}
    {snapshot&&<>
      {!snapshot.deliveries.length&&!draft&&<p>No delivery planned for this entry.</p>}
      <ul>{snapshot.deliveries.map(row=><li key={row.id}><strong>{row.destination}</strong> · {deliveryLabel(row)}
        <p><time dateTime={row.due_at}>{new Date(row.due_at).toLocaleString(undefined,{timeZone:row.timezone})}</time> · {row.timezone}</p>
        {row.caption&&<p>{row.caption}</p>}{row.creative_link_id&&snapshot.creatives.filter(c=>c.id===row.creative_link_id).map(c=><Link key={c.id} to={creativeAssetsHref(projectId,c.source,c.service_id)}>{c.title} · open creative</Link>)}
        {row.result_url&&<a href={row.result_url} target="_blank" rel="noreferrer">View published result</a>}
        {row.remote_id&&<p>Facebook receipt {row.remote_id}</p>}
        {row.team_copy&&<p>Managed in the team workspace. Open the original activity there to schedule or verify this package.</p>}
        {snapshot.can_write&&!row.team_copy&&<div className="calendar-actions">
          {row.state==='planned'&&<button disabled={busy} type="button" onClick={()=>start(row)}>Edit delivery</button>}
          {row.state==='planned'&&row.mode==='automatic'&&<button disabled={busy||!snapshot.can_publish||snapshot.account?.page_id!==row.facebook_page_id} type="button" onClick={()=>run(()=>schedule(row))}>Approve &amp; schedule on Facebook</button>}
          {row.state==='planned'&&row.mode==='review'&&row.facebook_page_id&&<button disabled={busy||!snapshot.can_publish||snapshot.account?.page_id!==row.facebook_page_id||localDeliveryTime(Date.now(),row.timezone).slice(0,10)<localDeliveryTime(row.due_at,row.timezone).slice(0,10)} type="button" onClick={()=>run(()=>schedule(row))}>Publish now on Facebook</button>}
          {['scheduled','submitted'].includes(row.state)&&<button type="button" disabled={busy} onClick={()=>run(async()=>{const result=await provider('verify',{id:row.id});if(alive.current){setNotice(result.state==='delivered'?'Published post verified.':'Publication is not yet verified.');setRefresh(n=>n+1)}})}>Check publication</button>}
          {(['planned','unknown','scheduled','submitted'].includes(row.state)||row.state==='sending'&&Date.now()-Date.parse(row.updated_at)>600000)&&<button type="button" disabled={busy} onClick={()=>{setDraft(null);setProof({row,url:''})}}>Record published link</button>}
        </div>}
      </li>)}</ul>
      {proof&&<form onSubmit={e=>{e.preventDefault();run(async()=>{await save(proof.row,{action:'record',url:proof.url.trim()});if(alive.current){setProof(null);setRefresh(n=>n+1);setNotice('Published link recorded.')}})}}>
        <label>Published URL<input required type="url" pattern="https://.+" value={proof.url} onChange={e=>setProof(p=>({...p,url:e.target.value}))}/></label>
        <button disabled={busy}>Save published link</button><button type="button" onClick={()=>setProof(null)}>Cancel</button>
      </form>}
      {draft&&<form className="calendar-fields" onSubmit={submitDraft}>
        <label>Delivery method<select value={draft.mode} onChange={e=>change('mode',e.target.value)}><option value="manual">Post manually</option><option value="review">Review on the day</option>
          {snapshot.can_publish&&snapshot.account&&<option value="automatic">Schedule on Facebook</option>}</select></label>
        {draft.mode==='review'&&snapshot.can_publish&&snapshot.account&&<label>Publish after review<select value={draft.page_id||''} onChange={e=>change('page_id',e.target.value)}><option value="">Post manually</option><option value={snapshot.account.page_id}>{snapshot.account.name} on Facebook</option></select></label>}
        {draft.mode==='automatic'||draft.mode==='review'&&draft.page_id?<p>Facebook Page · {snapshot.account?.name}</p>:<label>Destination account<input required maxLength={180} placeholder="e.g. HomeSentra on Instagram" value={draft.destination} onChange={e=>change('destination',e.target.value)}/></label>}
        <label>Caption or delivery copy<textarea maxLength={12000} value={draft.caption} onChange={e=>change('caption',e.target.value)}/></label>
        <label>Creative version<select value={draft.creative_link_id} onChange={e=>change('creative_link_id',e.target.value)}><option value="">Text only</option>
          {snapshot.creatives.map(c=><option key={c.id} value={c.id} disabled={(draft.mode==='automatic'||draft.mode==='review'&&draft.page_id)&&!c.facebook_photo}>{c.title} · {c.format}</option>)}</select></label>
        <label>Date &amp; time<input required type="datetime-local" value={draft.local_time} onChange={e=>change('local_time',e.target.value)}/></label>
        <label>Time zone<input required value={draft.timezone} onChange={e=>change('timezone',e.target.value)}/></label>
        <div className="calendar-actions"><button disabled={busy}>{draft.mode==='automatic'?'Approve & schedule on Facebook':'Save delivery'}</button><button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button></div>
      </form>}
      {snapshot.can_write&&!snapshot.date&&<p>Set the entry’s calendar date before adding a destination.</p>}
      {snapshot.can_write&&!draft&&!proof&&<button type="button" disabled={busy||!snapshot.date} onClick={()=>start(null)}>Add destination</button>}
      <Link to={activityCreativeHref(projectId,recordKind,recordId)}>Create or link a creative in Workshop</Link>
      {snapshot.can_connect&&<Link to={'/sphere/workspace/projects/'+encodeURIComponent(projectId)+'?tab=overview&settingsView=connectors&connector=facebook'}>
        {snapshot.account?'Manage Facebook publishing connection':'Connect a Facebook Page in Settings'}
      </Link>}
    </>}</>}
  </section>
}

import {useEffect,useRef,useState} from 'react'
import './portfolioTools.css'
import NewsletterLayout from './NewsletterLayout.jsx'
import {supabase} from '../lib/supabase'

const recent=value=>Boolean(value&&Date.now()-Date.parse(value)<300000)
const button='workspace-button'
function sendWindow(time,zone){
 if(!time)return null
 // PKT has no daylight-saving changes. Other zones are validated on the server.
 if(zone!=='Asia/Karachi')return 'Check the Chicago weekday before scheduling in this time zone.'
 const at=new Date(time+'+05:00')
 if(!Number.isFinite(at.getTime()))return null
 const fmt=timeZone=>at.toLocaleString('en-US',{timeZone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
 const chicago=fmt('America/Chicago')
 return {text:fmt('Asia/Karachi')+' PKT · '+chicago+' Chicago',weekend:/^(Sat|Sun)/.test(chicago)}
}

export default function EmailHandoff({row,refresh}){
 const {project:{project_id:p_project},kind:p_kind,sourceId:p_source}=row
 const [data,set]=useState(null),[busy,lock]=useState(false),[error,fail]=useState('')
 const [notice,notify]=useState(''),[segment,pick]=useState('')
 const [when,changeTime]=useState(''),[zone,changeZone]=useState('Asia/Karachi')
 const windowCheck=sendWindow(when,zone)
 const pending=useRef(false)
 const c=data?.campaign,l=data?.link
 const list=data?.segments.find(s=>s.name===(segment||l?.segment||''))
 const html=data?.layout?.format==='html'
 const pinned=!data?.html_supported||l?.layout_revision===(data.layout?.revision||0)
 const current=Boolean(c&&pinned&&data.version&&l.version_id===data.version&&l.revision===c.revision&&data.copy===c.body)
 const ready=data?.service&&recent(html?data?.html_worker:data?.worker)&&recent(data?.inbox)
 useEffect(()=>{
  let live=true
  supabase.rpc('sphere_email',{p_project,p_kind,p_source}).then(({data,error})=>{
   if(!live)return
   if(error)fail(error.code==='42501'?'Campaign setup requires an active project and an owner or assigned manager.':error.message)
   else set(data)
  },()=>{if(live)fail('Unable to load this campaign.')})
  return ()=>{live=false}
 },[p_project,p_kind,p_source])
 async function act(action,fields={}){
  if(pending.current)return
  if(action==='schedule'&&!window.confirm('Authorize delivery to '+c.count+' recipients from '+c.sender+' at '+fields.local_time+' '+fields.zone+'?'))return
  if(action==='cancel'&&!window.confirm('Cancel this release before dispatch?'))return
  if(action==='unsubscribe'&&!window.confirm('Suppress this address across all organization campaigns?'))return
  pending.current=true;lock(true);fail('');notify('')
  try{
   const {data:result,error}=await supabase.rpc('sphere_email',{p_project,p_kind,p_source,p_action:action,
    p_input:{...(['save','approve','schedule'].includes(action)?{format:data.layout?.format||'plain',layout_revision:data.layout?.revision||0}:{}),...fields,version:data?.version,campaign:c?.id,revision:c?.revision}})
   if(error)throw error
   set(result)
   notify(({layout:fields.format==='html'?'Newsletter preview saved. Sending stays off.':'Plain text restored.',consent:'Subscriber recorded.',unsubscribe:'Address suppressed.',save:'Draft saved for review.',approve:'Approved. Choose a release time separately.',schedule:'Campaign scheduled.',cancel:'Release cancelled.',verify:'Report saved.'})[action]||'')
   if(action!=='read'&&action!=='layout')refresh?.()
   return true
  }catch(e){fail(e.message||'Refresh campaign status before retrying.')}
  finally{pending.current=false;lock(false)}
 }
 const submit=action=>async event=>{
  event.preventDefault()
  const form=event.currentTarget
  const fields=Object.fromEntries(new FormData(form))
  if(action==='consent')fields.consent_at=new Date(fields.consent_at).toISOString()
  if(action==='save')fields.count=list?.size
  if(await act(action,fields)&&['consent','unsubscribe'].includes(action))form.reset()
 }
 return <section className="pf-form workspace-card space-y-3 p-4 break-words" aria-label="Sphere email campaign">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3>Email campaign · {c?.state||'Setup'}</h3>
   <button type="button" className={button} disabled={busy} onClick={()=>act('read')}>Refresh campaign</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {data&&<>
   <div className="sd-progress" aria-label="Campaign checks">{[
    ['Service',data.service],['Approved copy',data.version],['Project sender',data.sender&&data.allowed],
    ['Eligible list',list?.size>0&&list.size<=500],['Saved copy and layout match',current],
    ['Delivery online',recent(html?data.html_worker:data.worker)],['Sales reply sync',recent(data.inbox)]
   ].map(([label,ok])=><span key={label} data-ready={!!ok}>{ok?'✓ ':'○ '}{label} </span>)}</div>
   <details><summary>Before authorizing a send</summary>
    <p>Check subject, preview text, phone and desktop rendering, links, footer and unsubscribe. Verify opt-in and suppression. Rehearse with one authorized internal subscriber and check the delivery report and Sales reply before a wider release.</p>
   </details>
   <p>{data.sender||'Connect a dedicated campaign mailbox.'} · Replies go to Sales → Inbox → Campaign replies.</p>
   <p>Delivery {recent(html?data.html_worker:data.worker)?'online':'offline'} · Reply sync {recent(data.inbox)?'online':'offline'}</p>
   {!data.service&&<p>Planning only. Activate the Marketing service for this project before approving a release.</p>}
   {!data.version&&<p>Approve copy in Project Work and clear dependencies to use it here.</p>}
   {data.sender&&!data.allowed&&<p>Ask the owner for permission to use this project sender.</p>}
   {data.owner&&<details>
    <summary>Manage project subscribers</summary>
    <p>Use documented opt-ins only. Subscribers must also be subscribed in Reach. Pending replies pause future campaigns for that address.</p>
    <form className="pf-form" onSubmit={submit('consent')}>
     <label>List name<input name="segment" maxLength={80} required/></label>
     <label>Subscriber email<input name="address" type="email" required/></label>
     <label>Consent evidence<input name="evidence" minLength={3} maxLength={1000} required/></label>
     <label>Consent date and time (device local)<input name="consent_at" type="datetime-local" required/></label>
     <button className={button} disabled={busy}>Record subscription</button>
    </form>
    <form className="pf-form" onSubmit={submit('unsubscribe')}>
     <label>Opt-out address<input name="address" type="email" required/></label>
     <button className={button} disabled={busy}>Unsubscribe across campaigns</button>
    </form>
   </details>}
   <p>{data.segments.length} subscriber lists · {data.version?'Copy approved':'Copy pending'} · {data.layout?.format==='html'?'HTML v'+data.layout.revision:'Plain text'}</p>
   <NewsletterLayout key={[data.layout?.revision,c?.state].join('/')} data={data} title={row.title||row.card?.title} busy={busy} save={act}>
   {c&&<article className="space-y-2">
    {!pinned&&<p role="alert">Layout changed. Save the campaign again before approval.</p>}
    <strong>{c.subject}</strong>
    <p>Revision {c.revision} · {l.brand} · {l.segment} · {c.count} recipients</p>
    <p className="max-h-64 overflow-auto whitespace-pre-wrap">{c.body}</p>
    {!current&&<p>Copy or approval changed. Review this revision before any new release.</p>}
    {c.due&&<p>Release time · {new Date(c.due).toLocaleString(undefined,{timeZone:c.zone})} {c.zone}</p>}
    {c.reason&&<p>{c.reason}</p>}
    {c.state==='unknown'&&<p>Waiting for provider confirmation. Do not resend.</p>}
    {['accepted','sending','unknown'].includes(c.state)&&<p>{data.replies} possible human replies · Review matches in Sales.</p>}
    {c.state==='accepted'&&<p>Provider accepted the campaign. Delivery needs a separate report.</p>}
    {l.outcomes&&<p>{l.outcomes.delivered} delivered · {l.outcomes.bounced} bounced · {l.outcomes.report}</p>}
   </article>}
   {data.allowed&&<>
    {(!c||['draft','approved','cancelled','blocked'].includes(c.state))&&
     <details key={c?.revision||'new'} open={!c}>
      <summary>{c?'Edit campaign and reset approval':'Prepare campaign'}</summary>
      <form className="pf-form" onSubmit={submit('save')}>
       <label>Sender display name<input name="brand" required minLength={2} maxLength={100} defaultValue={l?.brand||''}/></label>
       <label>Subject<input name="subject" maxLength={240} required defaultValue={c?.subject||row.title||row.card?.title||''}/></label>
       <label>Subscriber list<select required name="segment" value={list?.name||''} onChange={e=>pick(e.target.value)}>
        <option value="" disabled>Select a project list</option>
        {data.segments.map(s=><option key={s.name} value={s.name}>{s.name} · {s.size}</option>)}
       </select></label>
       {!data.segments.length&&<p>The owner must record consent for this project first.</p>}
       {data.copy&&<p className="max-h-64 overflow-auto whitespace-pre-wrap">{data.copy}</p>}
       <button className={button} disabled={busy||!data.version||!list?.size||list.size>500}>Save draft for review</button>
      </form>
     </details>}
    {current&&c.state==='draft'&&<button className={button} type="button" disabled={busy||!data.service} onClick={()=>act('approve')}>Approve this revision</button>}
    {current&&c.state==='approved'&&<form className="pf-form" onSubmit={submit('schedule')}>
      <label>Release time<input name="local_time" type="datetime-local" value={when} onChange={e=>changeTime(e.target.value)} required/></label>
      <label>Time zone<input name="zone" value={zone} onChange={e=>changeZone(e.target.value)} required/></label>
      {windowCheck&&<p role="status">{windowCheck.text||windowCheck}{windowCheck.weekend?' · Choose a Chicago weekday.':''}</p>}
      {!ready&&<p>Check Marketing access, delivery and reply sync before scheduling.</p>}
      <button className={button} disabled={busy||!ready||!!windowCheck?.weekend}>Schedule approved campaign</button>
    </form>}
    {['approved','scheduled','preparing'].includes(c?.state)&&<button disabled={busy} type="button" className={button} onClick={()=>act('cancel')}>Cancel release</button>}
    {c?.state==='accepted'&&!l.outcomes&&<form className="pf-form" onSubmit={submit('verify')}>
     <label>Delivered<input required type="number" name="delivered" min="0"/></label>
     <label>Bounced<input required type="number" name="bounced" min="0"/></label>
     <label>Final report reference<input name="report" required minLength={5} maxLength={250}/></label>
     <button disabled={busy} className={button}>Save verified counts</button>
    </form>}
   </>}
   </NewsletterLayout>
  </>}
 </section>
}

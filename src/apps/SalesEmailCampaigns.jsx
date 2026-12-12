import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export async function campaignAction(org,op,input={}){
  const {data,error}=await supabase.rpc('sales_email_campaign',{org,op,input})
  if(error)throw new Error(error.message)
  return data
}

export default function SalesEmailCampaigns({org}) {
  const [catalog,setCatalog]=useState(null),[selected,setSelected]=useState(()=>new URLSearchParams(location.search).get('email_campaign')||'')
  const [draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [when,setWhen]=useState(''),[zone,setZone]=useState('America/Chicago')
  const current=catalog?.campaigns.find(c=>c.id===selected)
  useEffect(()=>{
    let active=true
    campaignAction(org,'dashboard').then(data=>{if(active)setCatalog(data)}).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[org])
  async function action(op,input,after){
    if(busy)return
    setBusy(true);setMessage('')
    try{
      await campaignAction(org,op,input)
      setCatalog(await campaignAction(org,'dashboard'))
      after?.();setMessage('Saved.')
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  function open(c){setSelected(c.id);setDraft(null);setWhen('');setZone(c.zone||'America/Chicago');setMessage('')}
  function edit(c){
    setDraft(c?{...c,project:c.project_id}:{id:crypto.randomUUID(),revision:0,title:'',subject:'',sender:'',body:'',project:'',audience:[]})
  }
  function field(key,value){setDraft(d=>({...d,[key]:value}))}
  const transition=(op,extra={})=>action(op,{id:current.id,revision:current.revision,...extra})
  return <section className="sales-desk-card sales-email-campaigns"><h2>Email campaigns</h2>
    {message&&<p role="status">{message}</p>}
    {catalog&&<><details><summary>Consented audience ({catalog.people.length})</summary>
      <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));action('consent',{...data,consent_at:new Date(data.consent_at).toISOString()},()=>form.reset())}}>
        <label>Email address<input required name="address" type="email"/></label>
        <label>Consent source or record<input required name="evidence" minLength={3} maxLength={1000}/></label>
        <label>Consent received<input required name="consent_at" type="datetime-local"/></label><button disabled={busy}>Record consent</button></form>
      <ul>{catalog.people.map(p=><li key={p.id}>{p.address} · {p.revoked_at?'Unsubscribed':p.evidence}
        {!p.revoked_at&&<button disabled={busy} onClick={()=>action('unsubscribe',{person:p.id})}>Record unsubscribe</button>}</li>)}</ul>
    </details>
    <button onClick={()=>{setSelected('');edit(null)}}>Create campaign</button>
    <ul>{catalog.campaigns.map(c=><li key={c.id}><button onClick={()=>open(c)}>{c.title} · {c.state}</button></li>)}</ul>
    {draft && <form onSubmit={e=>{e.preventDefault();action('save',draft,()=>{setSelected(draft.id);setDraft(null)})}}>
      <label>Project<select aria-label="Project" required value={draft.project} onChange={e=>field('project',e.target.value)}><option value="">Choose a project</option>
        {catalog.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {[['title','Campaign name'],['sender','Sender email'],['subject','Subject']].map(([key,label])=><label key={key}>{label}
        <input required type={key==='sender'?'email':'text'} value={draft[key]} onChange={e=>field(key,e.target.value)}/></label>)}
      <label>Email body<textarea required maxLength={32000} value={draft.body} onChange={e=>field('body',e.target.value)}/></label>
      <fieldset><legend>Audience ({draft.audience.length} selected)</legend>
        {catalog.people.filter(p=>!p.revoked_at).map(p=><label key={p.id}><input type="checkbox" checked={draft.audience.includes(p.id)}
          onChange={e=>field('audience',e.target.checked?[...draft.audience,p.id]:draft.audience.filter(id=>id!==p.id))}/>{p.address}</label>)}</fieldset>
      <button disabled={busy||!draft.audience.length}>Save draft for preview</button></form>}
    {current&&!draft&&<article><h3>{current.title}</h3>
      <p>Revision {current.revision} · {current.state}{current.approved_revision?' · Approved revision '+current.approved_revision:''}</p>
      <p>From {current.sender}</p><h4>{current.subject}</h4><p style={{whiteSpace:'pre-wrap'}}>{current.body}</p>
      <details><summary>Preview audience ({current.audience.length})</summary>{current.audience.map(id=>{
        const p=catalog.people.find(a=>a.id===id)
        return <p key={id}>{p?.address||'Unavailable'}{p?.revoked_at?' · Unsubscribed':''}</p>
      })}</details>
      {current.reason&&<p>{current.reason}</p>}
      {current.due_at&&<p>{new Date(current.due_at).toLocaleString(undefined,{timeZone:current.zone})} · {current.zone}</p>}
      {['draft','approved','blocked','cancelled'].includes(current.state)&&<button disabled={busy} onClick={()=>edit(current)}>Edit draft</button>}
      {current.state==='draft'&&<button disabled={busy} onClick={()=>transition('approve')}>Approve this revision</button>}
      {['approved','scheduled'].includes(current.state)&&<form onSubmit={e=>{e.preventDefault();transition('schedule',{local_time:when,zone})}}>
        <label>Send at<input type="datetime-local" required value={when} onChange={e=>setWhen(e.target.value)}/></label>
        <label>Time zone<input required value={zone} onChange={e=>setZone(e.target.value)}/></label>
        <button disabled={busy}>{current.state==='scheduled'?'Reschedule':'Schedule'}</button></form>}
      {['approved','scheduled','preparing'].includes(current.state)&&<button disabled={busy} onClick={()=>transition('cancel')}>Cancel campaign</button>}
      {current.state==='unknown'&&<p>Awaiting provider confirmation. Automatic repeat sending is paused.</p>}
    </article>}</>}
  </section>
}

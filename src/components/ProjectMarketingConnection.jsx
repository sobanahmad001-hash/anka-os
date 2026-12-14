import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function ProjectMarketingConnection({project, initiallyOpen=false, signal}) {
  const [open,setOpen] = useState(initiallyOpen)
  const [settings,setSettings] = useState(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [revision,setRevision] = useState(0)
  const active = useRef(false)
  const inFlight = useRef(false)
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    if(!open||signal?.aborted)return
    let current=true
    async function read() {
      const query=supabase.rpc('project_marketing_publishing_connection',{p_org:project.organization_id,p_project:project.id})
      const {data,error}=await (signal?query.abortSignal(signal):query)
      if(!current||signal?.aborted)return
      if(error||data?.project_id!==project.id)throw Error('Facebook publishing settings could not be loaded.')
      setSettings(data)
    }
    setError('')
    read().catch(e=>{if(current&&!signal?.aborted)setError(e.message)})
    return ()=>{current=false}
  },[open,project.id,project.organization_id,signal,revision])

  async function update(action,fields={}) {
    if(inFlight.current||!settings?.can_connect||signal?.aborted)return
    inFlight.current=true
    setBusy(true)
    setError('')
    try {
      const {data,error}=await supabase.functions.invoke('marketing-delivery',{signal,body:{
        action,org:project.organization_id,project:project.id,...fields
      }})
      if(error) {
        const details=await error.context?.clone?.().json().catch(()=>null)
        throw Error(details?.error||'The connection could not be updated. Reopen its settings to check.')
      }
      if(action==='connect'?data?.pageId!==fields.pageId:data?.disconnected!==true)throw Error('Refresh to check the saved connection.')
      if(active.current&&!signal?.aborted){setSettings(null);setRevision(n=>n+1)}
    } catch(e) {
      if(active.current&&!signal?.aborted)setError(e.message)
    } finally {
      inFlight.current=false
      if(active.current)setBusy(false)
    }
  }
  function connect(event) {
    event.preventDefault()
    const fields=event.currentTarget.elements
    const input={pageId:fields.pageId.value.trim(),token:fields.token.value.trim()}
    fields.token.value=''
    void update('connect',input)
  }
  return <details className="workspace-card space-y-2 p-4" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Facebook Page publishing</summary>
    {open&&<div className="mt-3 space-y-3">
      {error&&<p role="alert">{error} <button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Refresh</button></p>}
      {!settings&&!error&&<p role="status">Checking this project’s Facebook Page…</p>}
      {settings?.account&&<><p>Connected to {settings.account.name} · {settings.account.page_id}</p>
        {settings.can_connect&&<button type="button" className="workspace-button" disabled={busy} onClick={()=>update('disconnect')}>Disconnect Page</button>}</>}
      {settings&&!settings.account&&<><p>Connect a Facebook Page to schedule text and single-image posts from the project calendar.</p>
        {settings.can_connect?<form onSubmit={connect} className="space-y-3">
          <label className="block">Facebook Page ID<input className="workspace-input" name="pageId" required pattern="[0-9]{1,32}" inputMode="numeric" /></label>
          <label className="block">Page access token for the Anka app<input className="workspace-input" name="token" required type="password" autoComplete="new-password" maxLength={8192}/></label>
          <button className="workspace-button workspace-button-primary" disabled={busy}>{busy?'Checking publishing access…':'Verify and connect Page'}</button>
        </form>:<p>A project administrator can connect this Page.</p>}</>}
    </div>}
  </details>
}

import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {projectCalendarHref} from '../data/marketingDestinationDelivery.js'
import {creativeSourceKey} from '../data/creativeWorkLinks.js'

export default function CreativeCalendarEntry({scope,actorId,source,campaignId,title,onLinked,disabled}){
  const storageKey='anka:creative-calendar:'+JSON.stringify([scope.organizationId,scope.projectId,scope.engagementId,actorId,creativeSourceKey(source)])
  const [pending,setPending]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{return null}})
  const [open,setOpen]=useState(Boolean(pending)),[form,setForm]=useState(pending?.fields||{title:title||'',platform:'',day:''})
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),lock=useRef(false)
  async function submit(e) {
    e.preventDefault()
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try {
      const request=pending||{id:crypto.randomUUID(),fields:form,campaignId:campaignId||null}
      sessionStorage.setItem(storageKey,JSON.stringify(request));setPending(request)
      const {data,error:failed}=await supabase.rpc('calendar_entry_from_marketing_creative',{p_org:scope.organizationId,p_project:scope.projectId,
        p_engagement:scope.engagementId,p_request:request.id,p_source:source,p_title:request.fields.title,p_platform:request.fields.platform,
        p_day:request.fields.day,p_campaign:request.campaignId})
      if(failed){
        if(['22023','40001','42501','23514','P0001'].includes(failed.code)){sessionStorage.removeItem(storageKey);setPending(null)}
        throw Error(failed.message)
      }
      if(data?.project_id!==scope.projectId||data.engagement_id!==scope.engagementId||data.source_key!==creativeSourceKey(source)||!data.target_id)throw Error('The calendar link could not be verified')
      sessionStorage.removeItem(storageKey);setPending(null);setOpen(false);onLinked(data)
    }catch(e){setError(e.message)}finally{lock.current=false;setBusy(false)}
  }
  if(!open)return <button type="button" disabled={disabled} onClick={()=>setOpen(true)}>Add to new calendar entry</button>
  return <form className="calendar-fields" onSubmit={submit}>
    <label>Calendar title<input value={form.title} required maxLength={200} disabled={busy||Boolean(pending)} onChange={e=>setForm(f=>({...f,title:e.target.value}))}/></label>
    <label>Platform<input value={form.platform} required maxLength={80} disabled={busy||Boolean(pending)} onChange={e=>setForm(f=>({...f,platform:e.target.value}))}/></label>
    <label>Calendar date<input value={form.day} required type="date" disabled={busy||Boolean(pending)} onChange={e=>setForm(f=>({...f,day:e.target.value}))}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className="calendar-actions"><button disabled={busy}>{pending?'Retry original save':'Save calendar entry'}</button>
      <button type="button" disabled={busy||Boolean(pending)} onClick={()=>setOpen(false)}>Cancel</button></div>
    <a href={projectCalendarHref(scope.projectId)}>Open project calendar</a>
  </form>
}

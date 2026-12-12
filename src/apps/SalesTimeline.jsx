import SalesCallOutcome from './SalesCallOutcome.jsx'
import SalesCallRecording from './SalesCallRecording'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

function initialEntry(){
  const date=new Date()
  return {id:crypto.randomUUID(),kind:'Note',when:new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16),body:'',participants:'',outcome:'',related:[],subject:'',duration:'',location:'',title:'',due:''}
}

export default function SalesTimeline({recordId,editable,revision}){
  const [entry,setEntry]=useState(initialEntry)
  const [related,setRelated]=useState([])
  const [items,setItems]=useState([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let mounted=true
    supabase.from('sales_relations').select('source:sales_records!record_id(id,name),target:sales_records!related_id(id,name)').or('record_id.eq.'+recordId+',related_id.eq.'+recordId).then(({data,error})=>{if(mounted){setRelated((data||[]).map(l=>l.source?.id===recordId?l.target:l.source).filter(Boolean));if(error)setError(error.message)}})
    supabase.rpc('sales_record_timeline',{target:recordId}).select('*,sales_tasks(title,due_at,completed_at)').order('occurred_at',{ascending:false}).limit(100).then(({data,error})=>{
      if(mounted){setItems(data||[]);if(error)setError(error.message)}
    })
    return ()=>{mounted=false}
  },[recordId,version,revision])
  const field=(key)=>({value:entry[key],onChange:e=>setEntry({...entry,[key]:e.target.value})})
  async function log(e){
    e.preventDefault()
    if(busy)return
    const form=new FormData(e.currentTarget)
    const due=form.get('due'),when=form.get('when')
    setBusy(true);setError('')
    try{
      const {error}=await supabase.rpc('sales_log_linked_entry',{entry_id:entry.id,target:recordId,entry_kind:entry.kind,happened:new Date(when).toISOString(),body:entry.body,related:entry.related,metadata:{subject:entry.subject,duration:entry.duration,location:entry.location,participants:entry.participants,outcome:entry.outcome},next_title:entry.title.trim()||null,next_due:due?new Date(due).toISOString():null})
      if(error)throw error
      setEntry(initialEntry());refresh(n=>n+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="space-y-3"><h2 className="text-xl">Activity and follow-up</h2>
    {error&&<p role="alert">{error}</p>}
    {editable&&<form onSubmit={log} className="space-y-2"><fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <label>Activity<select {...field('kind')}>{['Call','Email','Meeting','Note'].map(k=><option key={k}>{k}</option>)}</select></label>
      <label>Occurred at<input name="when" type="datetime-local" required {...field('when')}/></label>
      <label>Summary<textarea required {...field('body')}/></label>
      <label>Participants<input {...field('participants')}/></label>
      {entry.kind==='Email'&&<label>Subject<input {...field('subject')}/></label>}{entry.kind==='Call'&&<label>Duration in minutes<input type="number" min="0" {...field('duration')}/></label>}{entry.kind==='Meeting'&&<label>Location or meeting link<input {...field('location')}/></label>}
      {related.map(r=><label key={r.id}><input type="checkbox" checked={entry.related.includes(r.id)} onChange={e=>setEntry({...entry,related:e.target.checked?[...entry.related,r.id]:entry.related.filter(id=>id!==r.id)})}/> Also show on {r.name}</label>)}
      <label>Outcome<input {...field('outcome')}/></label>
      <label>Next task<input required={Boolean(entry.due)} {...field('title')}/></label>
      <label>Task due<input required={Boolean(entry.title.trim())} name="due" type="datetime-local" {...field('due')}/></label>
    </fieldset><button disabled={busy} className="rounded-lg border px-3 py-2">Log activity</button></form>}
    <ol className="divide-y">{items.map(a=><li className="py-3" key={a.id}><strong>{a.kind}</strong> · {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p><SalesCallOutcome activity={a}/>{a.details.source==='CallHippo'&&<SalesCallRecording activityId={a.id}/>}{[a.details.subject,a.details.location,a.details.duration&&a.details.duration+' minutes'].filter(Boolean).join(' · ')}{a.details.participants&&<p>Participants · {a.details.participants}</p>}{a.details.outcome&&<p>Outcome · {a.details.outcome}</p>}{[a.sales_tasks].flat().filter(Boolean).map(t=><p key={t.title}>Next task · {t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</li>)}</ol>
  </section>
}

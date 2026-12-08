import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

function initialEntry(){
  const date=new Date()
  return {id:crypto.randomUUID(),kind:'Note',when:new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16),body:'',participants:'',outcome:'',title:'',due:''}
}

export default function SalesTimeline({recordId,editable}){
  const [entry,setEntry]=useState(initialEntry)
  const [items,setItems]=useState([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let mounted=true
    supabase.from('sales_activities').select('*,sales_tasks(title,due_at,completed_at)').eq('record_id',recordId).order('occurred_at',{ascending:false}).limit(100).then(({data,error})=>{
      if(mounted){setItems(data||[]);if(error)setError(error.message)}
    })
    return ()=>{mounted=false}
  },[recordId,version])
  const field=(key)=>({value:entry[key],onChange:e=>setEntry({...entry,[key]:e.target.value})})
  async function log(e){
    e.preventDefault()
    if(busy)return
    setBusy(true);setError('')
    try{
      const {error}=await supabase.rpc('sales_log_entry',{entry_id:entry.id,target:recordId,entry_kind:entry.kind,happened:new Date(entry.when).toISOString(),body:entry.body,metadata:{participants:entry.participants,outcome:entry.outcome},next_title:entry.title.trim()||null,next_due:entry.due?new Date(entry.due).toISOString():null})
      if(error)throw error
      setEntry(initialEntry());refresh(n=>n+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="space-y-3"><h2 className="text-xl">Activity and follow-up</h2>
    {error&&<p role="alert">{error}</p>}
    {editable&&<form onSubmit={log} className="space-y-2"><fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <label>Activity<select {...field('kind')}>{['Call','Email','Meeting','Note'].map(k=><option key={k}>{k}</option>)}</select></label>
      <label>Occurred at<input type="datetime-local" required {...field('when')}/></label>
      <label>Summary<textarea required {...field('body')}/></label>
      <label>Participants<input {...field('participants')}/></label>
      <label>Outcome<input {...field('outcome')}/></label>
      <label>Next task<input required={Boolean(entry.due)} {...field('title')}/></label>
      <label>Task due<input required={Boolean(entry.title.trim())} type="datetime-local" {...field('due')}/></label>
    </fieldset><button disabled={busy} className="rounded-lg border px-3 py-2">Log activity</button></form>}
    <ol className="divide-y">{items.map(a=><li className="py-3" key={a.id}><strong>{a.kind}</strong> · {new Date(a.occurred_at).toLocaleString()}<p>{a.summary}</p>{a.details.participants&&<p>Participants · {a.details.participants}</p>}{a.details.outcome&&<p>Outcome · {a.details.outcome}</p>}{[a.sales_tasks].flat().filter(Boolean).map(t=><p key={t.title}>Next task · {t.title} · {new Date(t.due_at).toLocaleString()}</p>)}</li>)}</ol>
  </section>
}

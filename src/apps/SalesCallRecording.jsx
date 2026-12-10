import {useState} from 'react'
import {supabase} from '../lib/supabase'

export default function SalesCallRecording({activityId}){
 const [analysis,setAnalysis]=useState(null)
 const [url,setUrl]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 async function open(){
   setBusy(true)
   const {data,error}=await supabase.from('sales_call_recordings').select('media_url,analysis').eq('activity_id',activityId).maybeSingle()
   setBusy(false)
   if(error||!data){setStatus(error?'Recording lookup failed.':'No accessible recording was supplied for this call.');return}
   setStatus('');setAnalysis(data.analysis);setUrl(data.media_url)
 }
 async function analyze(){
   setBusy(true);setStatus('')
   try{
     const call=await supabase.from('sales_activities').select('record_id').eq('id',activityId).single()
     if(call.error)throw call.error
     const link=await supabase.from('sales_relations').select('related_id').eq('record_id',call.data.record_id).eq('relation','company').single()
     if(link.error)throw Error('Link this contact to one company before analyzing.')
     const {data,error}=await supabase.functions.invoke('sales-research',{body:{mode:'call_analysis',activity:activityId,company:link.data.related_id}})
     if(error){const response=await error.context?.clone?.().json().catch(()=>null);throw Error(response?.error||error.message)}
     if(data.error)throw Error(data.error)
     setAnalysis(data.analysis)
   }catch(e){setStatus(e.message)}finally{setBusy(false)}
 }
 return <div>{url?<audio controls preload="none" src={url} onError={()=>setStatus('CallHippo could not play this recording. Its link may have expired.')}/>:<button type="button" disabled={busy} onClick={open}>Listen to recording</button>}{url&&!analysis&&<button type="button" disabled={busy} onClick={analyze}>Analyze recording with OpenAI · up to $0.25</button>}
 {analysis&&<section><h4>What was said</h4>{analysis.partial&&<p>Summary covers the first part of the transcript.</p>}{analysis.statements.map((s,i)=><div key={i}><p>{s.summary}</p><blockquote>“{s.quote}” · {s.attribution}</blockquote></div>)}<h4>Suggested next steps</h4><ul>{analysis.actions.map((s,i)=><li key={i}>{s}</li>)}</ul></section>}
 {status&&<p role="status">{status}</p>}</div>
}
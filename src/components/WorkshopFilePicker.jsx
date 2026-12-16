import {approvedFile,mediaIndex} from '../data/workshopVisuals.js'
import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {verifiedFrameBytes} from '../data/creativeAssembly.js'
import {originalReader, projectMediaClient} from '../data/projectDesignerMedia.js'

const extensions = {'image/jpeg':'jpg','image/png':'png','video/mp4':'mp4','video/quicktime':'mov'}

// Only the chosen bytes become an ordinary assignment file on save. Personal
// prompts, job handles and private generation URLs never enter the work record.
export default function WorkshopFilePicker({projectId,onSelect,reuse=false,photosOnly=false}) {
  const [approved,setApproved]=useState(null)
  const [jobs,setJobs]=useState(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const request=useRef(null)
  useEffect(()=>{
    setBusy(false)
    setError('')
    setJobs(null)
    setApproved(null)
    return ()=>request.current?.abort()
  },[projectId])
  async function website(row){
    request.current?.abort()
    const controller=new AbortController()
    request.current=controller
    const {signal}=controller
    setBusy(true);setError('');setJobs(null)
    try{
      if(row){
        const file=await approvedFile(supabase,projectId,row,signal)
        signal.throwIfAborted()
        setApproved(null);onSelect(file)
      }else{
        const result=await mediaIndex(supabase,projectId)
        signal.throwIfAborted()
        setApproved(result.approved.filter(a=>!photosOnly||a.type.startsWith('image/')))
      }
    }catch(e){if(!signal.aborted){setApproved(null);setError(e.message)}}
    finally{if(!signal.aborted)setBusy(false)}
  }
  async function load(job,output){
    setApproved(null)
    request.current?.abort()
    const controller=new AbortController()
    request.current=controller
    const {signal}=controller
    setBusy(true)
    setError('')
    const invoke=projectMediaClient(supabase,projectId,signal,()=>setJobs(null))
    try {
      if(!job) {
        const {jobs:rows}=await invoke('list')
        setJobs(rows.filter(row=>row.status==='ready'&&row.outputs?.length&&(!photosOnly||row.kind==='image')))
        return
      }
      const {outputs}=await originalReader(invoke).read(job)
      const source=outputs.find(row=>row.id===output.id)
      const bytes=await verifiedFrameBytes(source,fetch,signal)
      signal.throwIfAborted()
      onSelect(new File([bytes],'Workshop-'+source.checksum.slice(0,10)+'.'+extensions[source.mime_type],{type:source.mime_type}))
      setJobs(null)
    }catch(e){if(!signal.aborted)setError(e.message)}
    finally{if(!signal.aborted)setBusy(false)}
  }
  return <div>
    <button className="workspace-button" type="button" disabled={busy} onClick={()=>jobs?setJobs(null):load()}>
      {busy?'Loading…':jobs?'Close Workshop files':'Choose from Workshop'}
    </button>
    {reuse&&<button className="workspace-button" type="button" disabled={busy} onClick={()=>approved?setApproved(null):website()}>
      {approved?'Close approved files':'Reuse approved website media'}</button>}
    {approved?.length===0&&<p>No approved website files are available. Attach a file to the page design and complete the required reviews first.</p>}
    {approved?.map(row=><button className="workspace-button block" type="button" disabled={busy} key={row.version} onClick={()=>website(row)}>
      {row.title} · {row.name}</button>)}
    {jobs?.length===0&&<p>No retained files yet.</p>}
    {jobs?.map(job=>job.outputs.map((output,index)=><button className="workspace-button block" type="button"
      key={job.id+':'+output.id} disabled={busy} onClick={()=>load(job,output)}>
      {job.kind} · {job.aspect} · {job.prompt?.slice(0,60)} · #{index+1}
    </button>))}
    {error&&<p role="alert">{error}</p>}
  </div>
}

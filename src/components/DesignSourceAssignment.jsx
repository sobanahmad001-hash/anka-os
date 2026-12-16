import {useEffect, useRef, useState} from 'react'
import {SourceRoleBrief} from './ProjectRoleWork.jsx'
import {supabase} from '../lib/supabase'

export function FrameLinks({desktop, mobile}) {
  return <span className="flex flex-wrap gap-3">
    {desktop && <a href={desktop} target="_blank" rel="noreferrer">Desktop frame</a>}
    {mobile && <a href={mobile} target="_blank" rel="noreferrer">Mobile frame</a>}
  </span>
}

function SourcePanel({projectId, kind, sourceId, teamCalendar}) {
  const [state,setState]=useState(null)
  const [designer,setDesigner]=useState('')
  const [editing,setEditing]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const [download,setDownload]=useState('')
  const alive=useRef(false)
  const flight=useRef(false)
  useEffect(()=>{
    alive.current=true
    const abort=new AbortController()
    async function read(){
      try {
        const result=await supabase.rpc('source_design_assignment',{p_project:projectId,p_kind:kind,p_source:sourceId}).abortSignal(abort.signal)
        if(abort.signal.aborted)return
        if(result.error)throw result.error
        setState(result.data)
        setDownload('')
        if(result.data.designers.length===1)setDesigner(result.data.designers[0].id)
      }catch(e){if(!abort.signal.aborted)setError(e.message)}
    }
    read()
    return ()=>{alive.current=false;abort.abort()}
  },[projectId,kind,sourceId,refresh])
  async function act(action){
    if(flight.current)return
    flight.current=true;setBusy(true);setError('')
    try {
      if(action==='assign'){
        const result=await supabase.rpc('source_design_assignment',{p_project:projectId,p_kind:kind,p_source:sourceId,p_designer:designer})
        if(result.error)throw result.error
        if(alive.current){setState(result.data);setEditing(false)}
      }else{
        const result=await supabase.storage.from('work-card-files').createSignedUrl(state.version.file_path,60,{download:state.version.filename})
        if(result.error)throw result.error
        if(alive.current)setDownload(result.data.signedUrl)
      }
    }catch(e){if(alive.current)setError(e.message)}
    finally{flight.current=false;if(alive.current)setBusy(false)}
  }
  const version=state?.version
  return <section aria-label="Design assignment" className="space-y-2 my-2">
    {state?.task&&<p><strong>Assigned design</strong> · {state.assignee_name||'Designer'} · {version?'Version '+version.number+' · '+version.status.replaceAll('_',' '):'Awaiting first draft'}</p>}
    {!teamCalendar&&state?.can_assign&&!state.task&&<button type="button" className="workspace-button" aria-expanded={editing} onClick={()=>setEditing(!editing)}>Assign design</button>}
    {editing&&<div className="flex flex-wrap items-end gap-2">{state.designers.length?<><label>Designer
      <select className="block" value={designer} onChange={e=>setDesigner(e.target.value)}><option value="">Select designer</option>
      {state.designers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <button type="button" className="workspace-button" disabled={busy||!designer} onClick={()=>act('assign')}>Add to designer queue</button></>:<p>Add a designer to this project to assign work.</p>}</div>}
    {version&&<div>{version.note&&<p className="whitespace-pre-wrap">{version.note}</p>}
      {version.desktop||version.mobile?<FrameLinks desktop={version.desktop} mobile={version.mobile}/>:version.figma&&<a href={version.figma} target="_blank" rel="noreferrer">Open Figma design</a>}
      {version.filename&&<p>{version.filename} · {download?<a href={download} target="_blank" rel="noreferrer">Download file</a>:<button type="button" disabled={busy} onClick={()=>act('file')}>Get design file</button>}</p>}
    </div>}
    {state?.reference&&<details><summary>Frames from the saved Figma build</summary><FrameLinks {...state.reference}/></details>}
    {state?.task&&<button type="button" className="workspace-button" disabled={busy} onClick={()=>{setError('');setRefresh(n=>n+1)}}>Refresh design</button>}
    {error&&<p role="alert">Design assignment: {error} <button type="button" onClick={()=>{setError('');setRefresh(n=>n+1)}}>Retry</button></p>}
  </section>
}
export default function DesignSourceAssignment(props){
  const [revision, refresh] = useState(0)
  function briefSaved(){
    refresh(value => value + 1)
    props.onBriefSaved?.()
  }
  return <><SourcePanel key={[props.projectId,props.kind,props.sourceId,revision].join('/')} {...props}/>
    {['page','project_task','engagement_work_item','guideline_general'].includes(props.kind)&&<SourceRoleBrief key={props.kind+props.sourceId} project={props.projectId} kind={props.kind} id={props.sourceId} onSaved={briefSaved}/>}</>
}

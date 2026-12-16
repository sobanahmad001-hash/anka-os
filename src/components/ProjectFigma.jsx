import {frameKind} from '../../supabase/functions/_shared/sphereDesignIndex.js'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function ProjectFigma({project,cardKey,onAttached,initiallyOpen=false,admin=false,scoped=false,category}) {
  const [open,setOpen]=useState(initiallyOpen)
  return <section><button type="button" className="workspace-button" aria-expanded={open} onClick={()=>setOpen(!open)}>
    {cardKey?'Choose from Figma':'Figma design file'}</button>
    {open&&<Picker key={[project.organization_id,project.id,cardKey].join(':')} {...{project,cardKey,onAttached,admin,scoped,category}}/>}</section>
}


function Picker({project,cardKey,onAttached,admin,scoped,category}) {
  const [settings,setSettings]=useState(null),[design,setDesign]=useState(null),[search,setSearch]=useState('')
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  const [primary,setPrimary]=useState(null)
  const [fileUrl,setFileUrl]=useState('')
  const pending=useRef(false),active=useRef(false)
  const scope={p_org:project.organization_id,p_project:project.id}
  async function invoke(action,params){
    const result=await supabase.functions.invoke('project-figma',{body:{org:project.organization_id,project:project.id,action,...params}})
    if(result.error){
      const message=await result.error.context?.json?.().catch(()=>null)
      throw Error(message?.error||result.error.message)
    }
    return result.data
  }
  useEffect(()=>{
    let current=true
    active.current=true
    async function load(){
      const {data,error}=await supabase.rpc('work_figma_settings',scope)
      if(error)throw error
      if(!current)return
      setSettings(data)
      if(admin&&!cardKey){
        const result=await supabase.rpc('sphere_figma_default',{o:project.organization_id,p:project.id})
        if(current&&!result.error)setPrimary(result.data)
      }
      if(cardKey&&data.file){
        const frames=await invoke('frames',{revision:data.revision})
        if(current)setDesign(frames)
      }
    }
    load().catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false;active.current=false}
  },[project.id,project.organization_id,cardKey,admin])
  async function select(file,node){
    if(pending.current)return
    pending.current=true;setBusy(true);setError('');setNotice('')
    try{
      if(cardKey){
        const [cardKind,cardId]=cardKey.split(':')
        await invoke('attach',{cardKind,cardId,node,version:design.version,revision:settings.revision})
        if(active.current){setNotice('Frame attached.');onAttached?.()}
      }else{
        const {data,error}=await supabase.rpc('set_work_figma_file',{...scope,p_revision:settings.revision,p_connection:file?.id??null,p_file:file?.file_key??null})
        if(error)throw error
        if(active.current){setSettings(data);setNotice(file?'Design file saved.':'Project Figma access disconnected. Existing attachments are kept.')}
      }
    }catch(e){if(active.current)setError(e.message)}
    finally{pending.current=false;if(active.current)setBusy(false)}
  }
  async function account(operation){
    if(pending.current)return
    pending.current=true;setBusy(true);setError('')
    try{
      if(operation==='use'){
       const result=await supabase.functions.invoke('sphere-website',{body:{action:'use-default',project_id:project.id,revision:settings.revision,file_url:fileUrl.trim()}})
       if(result.error)throw Error('Unable to bind this file. Confirm the main account has access or choose project sign-in.')
       const latest=await supabase.rpc('work_figma_settings',scope)
       if(latest.error)throw latest.error
       if(active.current){setSettings(latest.data);setNotice('Connected with the main account. Automatic scan queued.')}
      }else{
       const result=await supabase.rpc('sphere_figma_default',{o:project.organization_id,p:project.id,operation})
       if(result.error)throw Error('Connect a project file with Figma sign-in first.')
       if(active.current){setPrimary(result.data);setNotice(result.data?'Organization account saved.':'Organization default cleared.')}
      }
    }catch(e){if(active.current)setError(e.message)}
    finally{pending.current=false;if(active.current)setBusy(false)}
  }
  async function connect(event){
    event.preventDefault()
    if(pending.current||!settings?.manage)return
    pending.current=true;setBusy(true);setError('')
    try{
      const {data,error}=await supabase.functions.invoke('project-figma-connect',{body:{
        org:project.organization_id,project:project.id,revision:settings.revision,file_url:fileUrl.trim()
      }})
      if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||'Figma sign-in is unavailable.')}
      const link=new URL(data.authorize_url)
      if(link.origin!=='https://www.figma.com'||link.pathname!=='/oauth')throw Error('Figma returned an unexpected sign-in address.')
      if(active.current)window.location.assign(link.href)
    }catch(e){if(active.current){setError(e.message);setBusy(false)}pending.current=false}
  }
  const outcome=!cardKey&&typeof window!=='undefined'?new URLSearchParams(window.location.search).get('figma'):null
  const feedback={connected:'Figma authorized for this project.',expired:'This sign-in expired. Connect again.',changed:'The project file changed. Review it before reconnecting.',cancelled:'Figma connection cancelled.',failed:'Figma sign-in could not finish. Try connecting again.','file-access':'The signed-in Figma account cannot open that file. Check sharing and reconnect.','rate-limited':'Figma is busy. Try connecting again later.'}
  const type=category||(cardKey?.startsWith('page:')?'website':cardKey?.startsWith('guideline')?'brand':'')
  const matches=design?.frames.filter(frame=>(!type||frameKind(frame)===type)&&(frame.page+' '+frame.name).toLowerCase().includes(search.toLowerCase()))
  return <fieldset disabled={busy} className="workspace-card min-w-0 space-y-2 p-3">
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {outcome&&feedback[outcome]&&<p role="status">{feedback[outcome]}</p>}
    {settings&&<p>{settings.file?'Design file · '+settings.file.name:settings.unavailable?'The selected Figma connection is unavailable.':'No Figma file connected.'}</p>}
    {!cardKey&&settings?.manage&&<>
      {settings.file&&<a target="_blank" rel="noreferrer" href={'https://www.figma.com/design/'+settings.file.file_key}>Open connected design in Figma</a>}
      {admin&&<div><p>Organization Figma account · {primary?'Connected':'Not selected'}</p>
       {settings.file&&primary?.project!==project.id&&<button type="button" onClick={()=>account('enable')}>Use this account as organization default</button>}
       {primary&&<button type="button" onClick={()=>account('disable')}>Clear default</button>}</div>}
      <form onSubmit={connect}>
        <label className="block">Project design link<input className="block w-full rounded border p-2" type="url" required placeholder="https://www.figma.com/design/…" value={fileUrl} onChange={e=>setFileUrl(e.target.value)}/></label>
        {primary&&<button type="button" className="workspace-button" disabled={!fileUrl.trim()} onClick={()=>account('use')}>Use main account for this file</button>}
        <button type="submit" className="workspace-button workspace-button-primary" disabled={!fileUrl.trim()}>Connect with Figma</button>
      </form>
      {!scoped&&settings.choices.filter(file=>file.id!==settings.file?.id).map(file=><button type="button" key={file.id} onClick={()=>select(file)}>Use connected file · {file.name}</button>)}
      {!scoped&&(settings.file||settings.unavailable)&&<button type="button" onClick={()=>select(null)}>Disconnect design file</button>}
    </>}
    {design&&<><label>Search frames <input value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <ul>{matches.map(frame=><li key={frame.id}><button type="button" onClick={()=>select(null,frame.id)}>{frame.page} / {frame.name} · {frame.id}</button></li>)}</ul>
      {!matches.length&&<p>No matching frames.</p>}</>}
  </fieldset>
}

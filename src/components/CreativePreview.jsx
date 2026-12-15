import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {designMedia, figmaSource} from '../data/creativePreview.js'
import './creativePreview.css'

const button = 'workspace-button'

async function signed(path, download) {
  const {data,error}=await supabase.storage.from('work-card-files').createSignedUrl(
    path,download ? 60 : 300,download ? {download:true} : undefined
  )
  if(error || !data?.signedUrl) throw new Error('File unavailable')
  return data.signedUrl
}

function Download({path}) {
  const [status,set]=useState('')
  const active=useRef(false)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  async function download(){
    set('busy')
    try {
      const link=document.createElement('a')
      link.href=await signed(path,true)
      if(!active.current)return
      link.rel='noreferrer'
      link.download=''
      link.click()
      set('')
    } catch {if(active.current)set('error')}
  }
  return <>
    {status==='error' && <span role="alert">Download failed. Retry or reopen the work.</span>}
    <button type="button" className={button} onClick={download} disabled={status==='busy'}>
      {status==='busy'?'Preparing…':'Download original'}
    </button>
  </>
}

function Media({path,file,name,kind}) {
  const [state,set]=useState(null)
  const [cycle,reload]=useState(0)
  useEffect(()=>{
    let url,active=true
    if(file) {
      url=URL.createObjectURL(file)
      set({file,url})
    } else {
      signed(path).then(value=>{if(active)set({url:value})})
        .catch(()=>{if(active)set({error:true})})
    }
    return ()=>{active=false;if(url)URL.revokeObjectURL(url)}
  },[file,path,cycle])
  const onError=()=>set({error:true,file})
  if(state?.error)return <div className="cp-placeholder">
    <strong>Preview unavailable</strong>
    <span>Check the file format or try opening the original.</span>
    <button className={button} type="button" onClick={()=>{set(null);reload(v=>v+1)}}>Retry preview</button>
  </div>
  if(!state?.url || state.file!==file)return <p role="status">Loading preview…</p>
  return kind==='image'
    ? <img src={state.url} alt={name} referrerPolicy="no-referrer" onError={onError}/>
    : <video src={state.url} aria-label={name} preload="metadata" playsInline controls onError={onError}/>
}

function Frame({frame,label,show,load}) {
  if(show)return <iframe title={label+' · live Figma preview'} src={frame.embed} referrerPolicy="no-referrer" allowFullScreen/>
  return <div className="cp-placeholder">
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6">
      {label==='Mobile' ? <><rect x="8" y="2" width="16" height="28" rx="3"/><path d="M14 26h4"/></>
        : <><rect x="2" y="4" width="28" height="20" rx="3"/><path d="M16 24v4m-6 0h12"/></>}
    </svg>
    <strong>{label==='Figma'?'Figma design':label+' frame'}</strong>
    {frame.embed?<><span>Live Figma content may change after submission.</span>
      <button className={button} type="button" onClick={load}>Load Figma preview</button></>
      : <span>Open the original to inspect this link.</span>}
  </div>
}

function Preview({design,file,draft=false}) {
  const [live,load]=useState('')
  const [chosen,pick]=useState('')
  const [expanded,expand]=useState(false)
  const dialog=useRef(null)
  useEffect(()=>{if(expanded) dialog.current?.showModal()},[expanded])
  const name=file?.name || design?.filename
  const kind=designMedia(name)
  const path=design?.file_path
  const sources=[]
  if(file || path || name) sources.push({label:'File'})
  for (const [key,label] of [['desktop','Desktop'],['mobile','Mobile'],['figma','Figma']]) {
    const frame=figmaSource(design?.[key])
    if(frame&&!sources.some(s=>s.frame?.original===frame.original))sources.push({label,frame})
  }
  const current=sources.find(s=>s.label===chosen)||sources[0]
  const frame=current?.frame
  const stage=<div className="cp-wrap">
    <div className="cp-bar">
      <div className="cp-caption">
        <strong>{draft?'Draft preview':design?.number?'Design v'+design.number:'Design preview'}</strong>
        {!draft&&design?.status&&<small>{design.status.replaceAll('_',' ')}</small>}
      </div>
      {sources.length>1&&<div className="cp-toggle" role="group" aria-label="Preview source">
        {sources.map(({label})=><button type="button" key={label} aria-pressed={current.label===label} onClick={()=>pick(label)}>{label}</button>)}
      </div>}
      {expanded?<button type="button" className={button} onClick={()=>dialog.current.close()}>Close preview</button>:
        current&&<button type="button" className={button} onClick={()=>expand(true)}>Expand</button>}
    </div>
    <div className="cp-stage">
      {frame?<Frame key={frame.original} show={live===frame.original} load={()=>load(frame.original)} frame={frame} label={current.label}/> :
        kind&&(file||path)?<Media key={file?'local':path} file={file||undefined} path={path} name={name} kind={kind}/> :
        <div className="cp-placeholder">
          <strong>{current?'No inline preview':'Awaiting creative'}</strong>
          <span>{file?'This file format cannot be previewed here.':path?'Download the original to review this format.':
            name?'The original is unavailable.':'No supported file or Figma frame is available yet.'}</span>
        </div>}
    </div>
    {current&&<div className="cp-bar">
      {frame?<><small>Requires Figma access · {current.label}</small>
        <a className={button} href={frame.original} target="_blank" rel="noreferrer">Open in Figma ↗</a></>:
        <><small>{name||'Design attachment'}</small>{path&&!file&&<Download key={path} path={path}/>}</>}
    </div>}
  </div>
  return <section className="cp-preview" aria-label="Creative preview">
    {expanded?<dialog ref={dialog} aria-label="Expanded creative" onClose={()=>expand(false)}>{stage}</dialog>:stage}
  </section>
}

function History({projectId,kind,sourceId,design}) {
  const [data,set]=useState(null)
  const [selected,pick]=useState('')
  const [open,toggle]=useState(false)
  const controller=useRef(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  async function load() {
    controller.current?.abort()
    const request=new AbortController()
    controller.current=request
    set({loading:true})
    try {
      const {data:history,error}=await supabase.rpc('team_work_collaboration',{
        p_project:projectId,p_kind:kind,p_source:sourceId,p_action:'history',
      }).abortSignal(request.signal)
      if(request.signal.aborted)return
      if(error||!Array.isArray(history?.designs))throw new Error('Unavailable')
      set({rows:history.designs.filter(v=>v.number<design.number)})
    }catch{if(!request.signal.aborted)set({error:true})}
  }
  const previous=data?.rows?.find(v=>v.id===selected)||data?.rows?.[0]
  return <details className="cp-brief" onToggle={event=>{toggle(event.currentTarget.open);if(event.currentTarget.open&&!data)load()}}>
    <summary>Compare previous designs</summary>
    {data?.loading&&<p role="status">Loading previous designs…</p>}
    {data?.error&&<p role="status">Design history unavailable. <button type="button" className={button} onClick={load}>Retry</button></p>}
    {data?.rows&&!previous&&<p>No earlier versions available.</p>}
    {open&&previous&&<>
      <div className="cp-bar">
        <label>Earlier design <select className={button} value={previous.id} onChange={e=>pick(e.target.value)}>
          {data.rows.map(row=><option key={row.id} value={row.id}>v{row.number}</option>)}
        </select></label>
        <small>Reference only · Current design v{design.number} above</small>
      </div>
      <div className="cp-pair">
        {[previous,design].map(row=><p key={row.id}><strong>v{row.number} notes</strong>{row.note||'No notes'}</p>)}
      </div>
      <Preview key={previous.id} design={previous}/>
    </>}
  </details>
}

export default function CreativePreview({projectId,kind,sourceId,design,file,draft}) {
  const key=[projectId,kind,sourceId,design?.id,draft,Boolean(file)].join('/')
  return <>
    <Preview key={key} design={design} file={file} draft={draft}/>
    {!draft&&projectId&&kind&&sourceId&&design?.number>1&&<History key={'history:'+key} {...{projectId,kind,sourceId,design}}/>}
  </>
}

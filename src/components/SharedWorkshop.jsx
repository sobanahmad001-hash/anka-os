import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {workshopStandards,figmaUrl,matchSource,shelfItems} from '../data/sharedWorkshop.js'
import {downloadFile} from '../data/workshopFiles.js'
import {WorkTools} from '../hooks/workTools.js'
import TeamCollaboration from './TeamCollaboration.jsx'
import './sharedWorkshop.css'

const button='workspace-button'
const labels={guideline_general:'Brand guidelines',page:'Website',design_assignment:'Design',work_item:'Design',project_task:'Project task',engagement_work_item:'Marketing'}
function status(item){
 const parts=[item.channel||labels[item.kind]||'Project Work']
 if(item.copy)parts.push('Copy v'+item.copy.number+(item.copy.approved?' approved':' for review'))
 if(item.design)parts.push('Design v'+item.design.number+(item.design.stale?' · Earlier copy':item.design.approved?' approved':' · '+item.design.status.replaceAll('_',' ')))
 if(item.frames?.status==='review')parts.push('Check frames')
 return parts.join(' · ')
}
function Guidance({data}){
 const {guide,brand}=data
 return <details className="sw-guidance"><summary>Project guidance{guide?.revision?' · revision '+guide.revision:''}</summary>
  <p><b>Anka Sphere</b> {workshopStandards}</p>
  {brand?.stale?<p role="status">Brand sources changed. Ask a manager to check the selected frames.</p>:brand&&<p><b>Brand v{brand.version}</b> {brand.guide}</p>}
  {!guide&&!brand&&<p>No approved project guidance yet.</p>}
  {Object.entries({summary:'Discovery',services:'Services',direction:'Strategy',identity:'Identity',search:'Search intent',system:'Layout'}).map(([key,title])=>
    guide?.[key]&&!(key==='identity'&&brand?.stale)&&<p key={key}><b>{title}</b> {guide[key]}</p>)}
 </details>
}

function Files({item}){
 const [error,fail]=useState('')
 async function download(file,design){
  fail('')
  try{
   if(!design)return await downloadFile(supabase,file)
   const {data,error}=await supabase.storage.from('work-card-files').download(file.path)
   if(error||!data)throw Error()
   const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}))
   const el=document.createElement('a')
   el.download=file.filename;el.href=url;el.click()
   setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch{fail('File unavailable. Refresh the project to check access.')}
 }
 return <div className="sw-files">
  {item.design?.filename&&(item.design.path?<button className={button} onClick={()=>download(item.design,true)}>↓ {item.design.filename}</button>:<small>{item.design.filename} · Restricted original</small>)}
  {item.files.map(file=><button className={button} key={file.path} onClick={()=>download(file,false)}>↓ {file.name} <small>{file.owner} · {Math.ceil(file.bytes/1024)} KB</small></button>)}
  {error&&<p role="alert">{error}</p>}
 </div>
}
function Reference({data,item}){
 const [mobile,set]=useState(false)
 const {copy,frames,design}=item
 return <section className="sw-reference">
  <small>{status(item)}</small><h2>{item.title}</h2>
  <p>{[item.writer&&'Writer · '+item.writer,item.designer&&'Designer · '+item.designer,item.due&&'Due '+item.due].filter(Boolean).join(' / ')}</p>
  {item.brief&&<p>{item.brief}</p>}
  {frames&&<div className="sw-links">
   {['confirmed','automatic'].includes(frames.status)&&data.file&&data.version?
    <><span>{frames.status==='confirmed'?'Selected':'Matched'} Figma frames</span>
     {['desktop','mobile'].map(device=><a key={device} target="_blank" rel="noreferrer" href={'https://www.figma.com/design/'+encodeURIComponent(data.file)+'?node-id='+encodeURIComponent(frames[device])+'&version-id='+encodeURIComponent(data.version)}>{device} ↗</a>)}</>:
     <span role="status">{frames.status==='review'?'Frame selection changed. Review both layouts.':'No current desktop and mobile pair.'}</span>}
  </div>}
  {design&&<div className="sw-links">{['figma','desktop','mobile'].map(key=>figmaUrl(design[key])&&
    <a key={key} href={figmaUrl(design[key])} target="_blank" rel="noreferrer">Submitted {key} ↗</a>)}</div>}
  {copy?<><div className="tw-line"><b>Copy v{copy.number} · {copy.owner}</b>
    {item.kind==='page'&&<button className={button} onClick={()=>set(!mobile)}>{mobile?'Full width':'Phone width'}</button>}</div>
    <div className="sw-copy" style={{maxWidth:mobile?'375px':'100%'}}>{copy.body}{copy.cta&&<p><b>{copy.cta}</b></p>}</div>
    {copy.instructions&&<p><b>Design brief</b> {copy.instructions}</p>}
    {item.kind==='page'&&<dl>{[['Search terms',copy.keywords],['SEO title',copy.seo_title],['Description',copy.seo_description]].map(([label,value])=>
     <div key={label}><dt>{label}</dt><dd>{value||'Pending'}</dd></div>)}</dl>}</>:<p>No shared copy yet. You can discuss the brief and prepare ideas now.</p>}
  {!!item.history?.length&&<details className="sw-guidance"><summary>Earlier submissions · {item.history.length}</summary>
    {item.history.map(v=><details key={v.number}><summary>Copy v{v.number} · {v.created.slice(0,10)}</summary><p>{v.body}</p></details>)}
  </details>}
  <Files item={item}/><Guidance data={data}/>
 </section>
}
function Detail({data,item,row,mode,open,route,view,current}){
 const [tab,choose]=useState(view==='Inbox'?'discussion':'work')
 const [hint,report]=useState('')
 const reference=[item.title,status(item),item.brief,data.brand?.stale?'Brand needs review':data.brand?.guide,data.guide?.summary,
  data.guide?.services,data.guide?.direction,data.guide?.search,item.copy?.keywords,item.copy?.instructions].filter(Boolean).join('\n')
 function action(cmd){
  if(['Brief','Preview','Work','SEO'].includes(cmd.action)){choose('work');return}
  if(['Library','Projects','Inbox','My Work','Calendar','Create','WordPress','Media'].includes(cmd.action))return route(cmd)
  if(row){open(row.key);return}
  report('This item is shared for discussion. Open your own assignment to edit or submit.')
 }
 return <div className="sw-detail">
  <div className="sw-controls">
   <button aria-pressed={tab==='work'} onClick={()=>choose('work')}>Work</button>
   {!current&&<button aria-pressed={tab!=='work'} onClick={()=>choose('discussion')}>Chat & comments</button>}
   {row&&<button className="ws-cta" onClick={()=>open(row.key)}>{current?'Return to Workshop':'Open assignment'} →</button>}
  </div>
  {hint&&<p role="status">{hint}</p>}
  <div className={'sw-pair sw-'+tab+(current?' sw-single':'')}>
   <Reference data={data} item={item}/>
   {!current&&<WorkTools.Provider value={{mode,shared:true,reference,action,initialTab:view==='Inbox'?1:0}}>
    <TeamCollaboration projectId={data.project} kind={item.kind} sourceId={item.id} revision={status(item)}/>
   </WorkTools.Provider>}
  </div>
 </div>
}

function Collection({project,mode,rows,open,route,view,term,filter,selection,select,active,refresh}){
 const id=project.project_id
 const [state,set]=useState(null)
 const [revision,tick]=useState(0)
 const kind=selection?.kind||'library',source=selection?.id||id
 useEffect(()=>{
  let alive=true,serial=0
  const fetch=async()=>{
   const n=++serial
   try{
    const {data,error}=await supabase.rpc('team_work_collaboration',{p_project:id,p_kind:kind,p_source:source,p_action:'library'})
    if(error||data?.project!==id||!Array.isArray(data.items)||kind!=='library'&&(data.items.length!==1||data.items[0].id!==source||data.items[0].kind!==kind))throw Error()
    if(alive&&n===serial)set(data)
   }catch{if(alive&&n===serial)set({error:true})}
  }
  fetch()
  const check=()=>{if(!document.hidden)fetch()}
  window.addEventListener('focus',check)
  const poll=setInterval(check,45000)
  return ()=>{alive=false;clearInterval(poll);window.removeEventListener('focus',check)}
 },[id,kind,source,revision,refresh])
 if(!state)return <p role="status">Opening {project.project_name}…</p>
 if(state.error)return <p role="alert">Could not open {project.project_name}. Check access or <button className={button} onClick={()=>tick(n=>n+1)}>Retry</button></p>
 if(selection){
  const item=state.items[0],row=matchSource(rows,id,item)
  return <Detail {...{item,row,mode,open,route,view}} data={state} current={!!row&&active?.key===row.key}/>
 }
 const items=shelfItems(state.items,view,term,filter)
 return <section className="sw-list">
  <h2>{project.project_name} <small>· {items.length}</small></h2>
  {view!=='Inbox'&&<Guidance data={state}/>}
  {!items.length&&<p role="status">{term||filter!=='All'?'No matching work.':view==='Inbox'?'No unread discussions.':'No shared work yet.'}</p>}
  {items.map(x=><button className="sw-item" key={x.kind+x.id} onClick={()=>select({project:id,kind:x.kind,id:x.id})}>
    <span><small>{status(x)}</small><strong>{x.title}</strong>
    {view==='Inbox'?<small>{x.excerpt}</small>:<small>{[x.writer,x.designer,x.design?.filename,...x.files.map(f=>f.name)].filter(Boolean).join(' · ')}</small>}</span>
    <span>{x.mentions>0?'@ '+x.mentions:x.unread>0?x.unread+' new':'→'}</span>
  </button>)}
 </section>
}
export default function SharedWorkshop({request,assigned,rows,mode,close,open,route,active}){
 const dialog=useRef(null)
 const view=request.action
 const [scope,set]=useState(request.project||'')
 const [selection,select]=useState(request.selection)
 const [filter,filterBy]=useState('All')
 const [term,search]=useState(request.query||'')
 const [refresh,again]=useState(0)
 const all=assigned.filter(p=>selection?selection.project===p.project_id:!scope||p.project_id===scope)
 useEffect(()=>{const el=dialog.current;el.showModal();return ()=>el.close()},[])
 return <dialog ref={dialog} className="sw-dialog" aria-label={view} onCancel={close}>
  <header className="sw-heading">
   {selection?<button className={button} onClick={()=>select(null)}>← {view}</button>:<h1>{view}</h1>}
   {selection?<strong>{all[0]?.project_name}</strong>:<select aria-label="Filter by project" value={scope} onChange={e=>set(e.target.value)}>
    <option value="">All my projects</option>{assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}</select>}
   <button className={button} onClick={()=>again(n=>n+1)} aria-label="Refresh library">↻</button>
   <button className={button} onClick={close}>Close</button>
  </header>
  {!selection&&<div className="sw-controls"><input type="search" aria-label="Search shared work" placeholder="Find a page, file, keyword or teammate" value={term} onChange={e=>search(e.target.value)}/>
   <select aria-label="Filter work" value={filter} onChange={e=>filterBy(e.target.value)}>
    {(view==='Inbox'?['All','Mentions']:['All','Website','Campaigns','Brand','Content','Design','Files']).map(x=><option key={x}>{x}</option>)}
   </select></div>}
  {!selection&&view==='Inbox'&&rows.filter(r=>r.actionable&&(r.review||r.changesDue)&&filter==='All'&&(!scope||scope===r.project.project_id)&&r.card.title.toLowerCase().includes(term.trim().toLowerCase())).map(r=>
    <button key={r.key} className="sw-item" onClick={()=>open(r.key)}><span><small>{r.project.project_name} · {r.nextAction}</small><strong>{r.card.title}</strong></span>→</button>)}
  {!all.length&&<p role="status">No project available. Check project access.</p>}
  {all.map(project=><Collection key={[project.project_id,selection?.kind,selection?.id].join('/')}
    {...{project,mode,rows,open,view,term,filter,selection,select,active,refresh}} route={cmd=>route(cmd,project.project_id)}/>)}
 </dialog>
}

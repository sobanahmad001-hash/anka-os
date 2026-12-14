import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {buildWebsitePreviewDocument} from './WebsiteNativeDesignPreview.jsx'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import WebsiteChildPages from './WebsiteChildPages.jsx'
import WebsiteImagePlacements from './WebsiteImagePlacements.jsx'
import WebsiteFigmaBuild from './WebsiteFigmaBuild.jsx'
import {displayPageTitle} from '../data/projectWorkPipeline.js'
import './pageDesignStudio.css'

import {keywordMapGroups} from '../data/websitePageWorkspace.js'
import {useSearchParams,useLocation} from 'react-router-dom'

function CanvasPage({project,page,onSelect,revision}){
 const [result,setResult]=useState(null),[images,setImages]=useState({})
 useEffect(()=>{
  let active=true
  supabase.rpc('read_website_page_design',{p_org:project.organization_id,p_project:project.id,p_page:page.id}).then(({data,error})=>{
   if(active)setResult(error?{error:true}:{row:data?.find(row=>row.evidence?.design?.proposal)})
  }).catch(()=>{if(active)setResult({error:true})})
  return ()=>{active=false}
 },[project.organization_id,project.id,page.id,revision])
 const row=result?.row,proposal=row?.evidence.design.proposal
 const preview=useMemo(()=>proposal&&buildWebsitePreviewDocument(proposal,'desktop',images,true),[proposal,images])
 return <article className="site-map-card">
  {proposal?.media.some(item=>item.kind==='photo_placement')&&<WebsiteImagePlacements project={project} page={page} row={row} controls={false} renderPreview={false} onImagesChange={setImages}/>}
  <button type="button" onClick={()=>onSelect(page.id)} aria-label={'Edit '+page.title} data-canvas-page={page.id}>
   <span className="site-map-thumb" aria-hidden="true">{proposal?<iframe title={page.title+' thumbnail'} tabIndex={-1} sandbox="" srcDoc={preview} style={{width:proposal.layout.desktop.width,height:proposal.layout.desktop.width/2,transform:'scale('+144/proposal.layout.desktop.width+')'}}/>:
    <span>{!result?'Loading…':result.error?'Preview unavailable':'No saved design'}</span>}</span>
   <strong>{page.title}</strong><small>{page.path}</small>
  </button></article>
}

export default function WebsiteDesignCanvas({project,pages=[],onManageInventory}){
 const [params,setParams]=useSearchParams()
 const [inventory,setInventory]=useState(null),[error,setError]=useState('')
 const [legacy,setLegacy]=useState(false)
 const [mapping,setMapping]=useState(false)
 const pageId=params.get('designPage')
 useEffect(()=>{
  let active=true
  setInventory(null);setError('')
  supabase.rpc('website_manual_inventory',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{
   if(!active)return
   if(error)throw error
   setInventory(data||[])
  }).catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[project.id,project.organization_id])
 const allPages=[...new Map([...pages,...(inventory||[])].map(p=>[p.id,p])).values()]
 const current=allPages.find(p=>p.id===pageId)
 function select(id){const next=new URLSearchParams(params);if(id)next.set('designPage',id);else next.delete('designPage');next.delete('designSection');setParams(next)}
 if (legacy) return <><button onClick={()=>setLegacy(false)}>Back to Figma designs</button><SavedDesignCanvas project={project} pages={allPages} onManageInventory={onManageInventory}/></>
 if (pageId) return <section><button onClick={()=>select('')}>Back to website designs</button>{current
  ?<WebsitePageDesign key={current.id} project={project} page={current} designOnly initialSection={params.get('designSection')}/>
  :<p role="status">{error||(inventory?'Page unavailable in this project.':'Loading page…')}</p>}</section>
 return <section className="website-inventory-view" aria-label="Website designs">
  <h3>Website designs</h3>
  {error&&<p role="alert">{error}</p>}
  {allPages.length>0?<><ul>{allPages.map(p=><li key={p.id}><button onClick={()=>select(p.id)}>{displayPageTitle(p.title)||p.path}</button> <small>{p.path}</small></li>)}</ul>
   <details onToggle={e=>setMapping(e.currentTarget.open)}><summary>Map several pages from Figma</summary>{mapping&&<WebsiteFigmaBuild project={project} pages={allPages}/>}</details></>
   :inventory?<button onClick={onManageInventory}>Add or import a page</button>:!error&&<p role="status">Loading pages…</p>}
  <details><summary>Previous Anka workspace</summary><button onClick={()=>setLegacy(true)}>Open saved design canvas</button></details>
 </section>
}

function SavedDesignCanvas({project,pages,onManageInventory}){
 const [figmaBatch,setFigmaBatch]=useState(false)
 const [params,setParams]=useSearchParams(),location=useLocation(),pageId=params.get('designPage')
 const [tree,setTree]=useState(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
 const restored=useRef(location.state?.fromWebsiteCanvas===project.id?location.state.canvasView:null)
 const [fit,setFit]=useState(1),[manualZoom,setManualZoom]=useState(restored.current?.zoom??null),[columns,setColumns]=useState(restored.current?.columns??3)
 const board=useRef(null),position=useRef(restored.current),drag=useRef(null),moved=useRef(false),previous=useRef(pageId)
 const zoom=manualZoom??fit
 function open(id){
  position.current={x:scroll.current.scrollLeft,y:scroll.current.scrollTop}
  const next=new URLSearchParams(params)
  next.set('designPage',id);next.delete('designSection')
  setParams(next,{state:{fromWebsiteCanvas:project.id,canvasView:{...position.current,zoom:manualZoom,columns}}})
 }
 function back(){
  const next=new URLSearchParams(params)
  next.delete('designPage')
  next.delete('designSection')
  setParams(next,{replace:true,state:location.state})
 }
 const pendingPosition=useRef(null)
 const scroll=useRef(null),[addedPages,setAddedPages]=useState([])
 const allPages=[...new Map([...pages,...addedPages].map(p=>[p.id,p])).values()].map(p=>({...p,title:displayPageTitle(p.title)||p.path}))
 async function reloadPages(){const {data,error}=await supabase.rpc('website_manual_inventory',{p_org:project.organization_id,p_project:project.id});if(error)throw error;setAddedPages(data||[]);setRefresh(n=>n+1)}
 useEffect(()=>{let active=true;supabase.rpc('website_manual_inventory',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{if(!active)return;if(error)throw error;setAddedPages(data||[])}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id])
 useEffect(()=>{let active=true;supabase.rpc('read_website_product_tree',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{if(active){if(error)throw error;setTree(data)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id,refresh])
 const selected=allPages.find(page=>page.id===pageId)
 const groups=keywordMapGroups(allPages,tree)
 const largestGroup=Math.max(1,...groups.map(group=>group.pages.length))
 useLayoutEffect(()=>{
  if(pageId||!scroll.current||!board.current)return
  const surface=scroll.current,content=board.current
  function measure(){
   const width=surface.clientWidth,height=surface.clientHeight
   if(!width||!height||!content.offsetWidth||!content.offsetHeight)return
   setColumns(Math.min(largestGroup,Math.max(1,Math.round(Math.sqrt(allPages.length*width/height*.75)))))
   setFit(Math.min(1,width/content.offsetWidth,height/content.offsetHeight))
  }
  measure()
  const observer=new ResizeObserver(measure)
  observer.observe(surface);observer.observe(content)
  return ()=>observer.disconnect()
 },[pageId,largestGroup,allPages.length])
 useLayoutEffect(()=>{
  if(!pageId&&previous.current&&scroll.current){
   const last=previous.current
   pendingPosition.current=position.current
   Array.from(scroll.current.querySelectorAll('[data-canvas-page]')).find(el=>el.dataset.canvasPage===last)?.focus({preventScroll:true})
   setRefresh(n=>n+1)
  }
  previous.current=pageId
 },[pageId])
 useLayoutEffect(()=>{
  const target=pendingPosition.current,surface=scroll.current
  if(pageId||!surface||!target)return
  surface.scrollTo({left:target.x,top:target.y,behavior:'instant'})
  if(Math.abs(surface.scrollLeft-target.x)<1&&Math.abs(surface.scrollTop-target.y)<1)pendingPosition.current=null
 },[pageId,columns,allPages.length,tree,zoom])
 function startPan(event){
  moved.current=false
  if(event.pointerType==='mouse'&&event.button===0)drag.current={x:event.clientX,y:event.clientY,left:event.currentTarget.scrollLeft,top:event.currentTarget.scrollTop}
 }
 function pan(event){
  const start=drag.current
  if(!start||!event.buttons)return
  const dx=event.clientX-start.x,dy=event.clientY-start.y
  if(!moved.current&&Math.hypot(dx,dy)<5)return
  moved.current=true;event.currentTarget.setPointerCapture(event.pointerId)
  event.currentTarget.scrollTo(start.left-dx,start.top-dy)
 }
 return <section className="site-map" aria-label="Website design canvas">
  {pageId&&<div><button type="button" onClick={back}>Back to website canvas</button>
   {selected?<WebsitePageDesign key={selected.id} project={project} page={selected} designOnly initialSection={params.get('designSection')}/>:<p role="status">{error||(tree?'Page unavailable in this project.':'Loading page…')}</p>}</div>}
  <div hidden={Boolean(pageId)}>
   <div className="design-canvas-toolbar"><h3>Website canvas</h3><span>{allPages.length} pages</span>
    <button aria-expanded={figmaBatch} onClick={()=>setFigmaBatch(value=>!value)}>Build pages from Figma</button>
    <button type="button" onClick={()=>{setManualZoom(null);scroll.current?.scrollTo(0,0)}}>Fit website</button>
    <label>Zoom <input aria-label="Canvas zoom" type="range" min={Math.min(fit,.25)} max="2" step=".01" value={zoom} onChange={e=>setManualZoom(Number(e.target.value))}/> {Math.round(zoom*100)}%</label>
   </div>
   {error&&<p role="alert">{error}</p>}
   {figmaBatch&&<WebsiteFigmaBuild project={project} pages={allPages}/>}
   <div className="site-map-window" ref={scroll} tabIndex={0} role="region" aria-label="Scrollable website overview"
     onPointerDown={startPan} onPointerMove={pan} onPointerUp={()=>{drag.current=null}} onPointerCancel={()=>{drag.current=null}}
     onClickCapture={event=>{if(moved.current&&event.detail){event.preventDefault();event.stopPropagation();moved.current=false}}}>
    <div ref={board} className="site-map-board" style={{zoom}}>
     {groups.map(group=><section key={group.id} aria-label={group.label}><h4>{group.label}</h4>
      <div className="site-map-grid" style={{gridTemplateColumns:'repeat('+Math.min(columns,group.pages.length)+', 160px)'}}>
       {group.pages.map(page=><CanvasPage key={page.id} project={project} page={page} revision={refresh} onSelect={open}/>)}
      </div></section>)}
    </div>
    {!allPages.length&&<p>{tree?'No inventory pages yet.':'Loading pages…'}</p>}
   </div>
   <details><summary>Manage pages</summary><button type="button" onClick={onManageInventory}>Create or import page</button><WebsiteChildPages project={project} pages={allPages} onSaved={reloadPages}/></details>
  </div>
 </section>
}

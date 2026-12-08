import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import WebsiteNativeDesignPreview from './WebsiteNativeDesignPreview.jsx'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import WebsiteChildPages from './WebsiteChildPages.jsx'
import WebsiteImagePlacements from './WebsiteImagePlacements.jsx'
import {displayPageTitle} from '../data/projectWorkPipeline.js'
import './pageDesignStudio.css'

function CanvasPage({project,page,parent,onSelect}){
 const host=useRef(null),[visible,setVisible]=useState(false),[row,setRow]=useState(null),[error,setError]=useState(''),[loaded,setLoaded]=useState(false),[images,setImages]=useState({})
 useEffect(()=>{const observer=new IntersectionObserver(entries=>setVisible(entries.some(e=>e.isIntersecting)),{rootMargin:'300px'});observer.observe(host.current);return()=>observer.disconnect()},[])
 useEffect(()=>{if(!visible||loaded)return;let active=true
  supabase.rpc('read_website_page_design',{p_org:project.organization_id,p_project:project.id,p_page:page.id}).then(({data,error})=>{if(!active)return;if(error)throw error;setRow((data||[]).find(r=>r.evidence?.design?.proposal)||null);setLoaded(true)}).catch(e=>{if(active)setError(e.message)})
  return()=>{active=false}
 },[visible,loaded,project.id,project.organization_id,page.id])
 return <article ref={host} className="design-canvas-page" aria-label={'Canvas page '+page.title}>
  <p>{parent||'Website root'} / {page.title}</p><h3><button onClick={()=>onSelect(page.id)}>{page.title||page.path}</button></h3><p>{page.path}</p>
  {error?<p role="alert">{error}</p>:!loaded?<p>Design loads when this page comes into view.</p>:!row?<p>No saved design yet. <button onClick={()=>onSelect(page.id)}>Prepare this page’s design</button></p>:<>{visible&&row.evidence.design.proposal.media.some(m=>m.kind==='photo_placement')&&<WebsiteImagePlacements project={project} page={page} row={row} renderPreview={false} controls={false} onImagesChange={setImages}/>}<p>One saved version · {row.id.slice(0,8)}</p>{visible?<div className="design-canvas-frames">{['desktop','mobile'].map(mode=><div key={mode}><button onClick={()=>onSelect(page.id)}>{mode==='desktop'?'Desktop':'Mobile'}</button><WebsiteNativeDesignPreview proposal={row.evidence.design.proposal} images={images} fixedMode={mode} onSelectSection={section=>onSelect(page.id,section)}/></div>)}</div>:<div style={{height:640}}>Responsive frames paused outside the viewport.</div>}</>}
 </article>
}

export default function WebsiteDesignCanvas({project,pages,onManageInventory}){
 const [tree,setTree]=useState(null),[error,setError]=useState(''),[selection,setSelection]=useState(()=>{const q=new URLSearchParams(globalThis.location?.search||'');return q.get('designPage')?{page:q.get('designPage'),section:q.get('designSection')||undefined}:null}),[zoom,setZoom]=useState(0.65),[refresh,setRefresh]=useState(0)
 function selectPage(value){setSelection(value);if(globalThis.location&&globalThis.history){const url=new URL(globalThis.location.href);for(const key of ['designPage','designSection'])url.searchParams.delete(key);if(value){url.searchParams.set('designPage',value.page);if(value.section)url.searchParams.set('designSection',value.section)}globalThis.history.pushState(null,'',url)}}
 useEffect(()=>{const back=()=>{const q=new URLSearchParams(globalThis.location.search);setSelection(q.get('designPage')?{page:q.get('designPage'),section:q.get('designSection')||undefined}:null)};globalThis.addEventListener?.('popstate',back);return()=>globalThis.removeEventListener?.('popstate',back)},[])
 const scroll=useRef(null),[addedPages,setAddedPages]=useState([])
 const allPages=[...new Map([...pages,...addedPages].map(p=>[p.id,p])).values()].map(p=>({...p,title:displayPageTitle(p.title)||p.path}))
 async function reloadPages(){const {data,error}=await supabase.rpc('website_manual_inventory',{p_org:project.organization_id,p_project:project.id});if(error)throw error;setAddedPages(data||[]);setRefresh(n=>n+1)}
 useEffect(()=>{let active=true;supabase.rpc('website_manual_inventory',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{if(!active)return;if(error)throw error;setAddedPages(data||[])}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id])
 useEffect(()=>{let active=true;supabase.rpc('read_website_product_tree',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{if(active){if(error)throw error;setTree(data)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id,refresh])
 const selected=allPages.find(p=>p.id===selection?.page)
 const labels=new Map([...allPages.map(p=>[p.id,p.title||p.path]),...(tree?.groups||[]).map(g=>[g.key,g.label])])
 const ordered=[...allPages].sort((a,b)=>(tree?.placements?.[a.id]||'').localeCompare(tree?.placements?.[b.id]||'')||a.path.localeCompare(b.path))
 return <section aria-label="Website design canvas">
  {selected&&<div><button onClick={()=>{selectPage(null);setRefresh(n=>n+1)}}>Back to website canvas</button><WebsitePageDesign key={selected.id} project={project} page={selected} designOnly initialSection={selection.section}/></div>}
  <div hidden={Boolean(selected)}>
   <div className="design-canvas-toolbar"><h2>Website canvas</h2><label>Zoom <input aria-label="Canvas zoom" type="range" min="0.2" max="1" step="0.05" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/>{Math.round(zoom*100)}%</label><button onClick={()=>{setZoom(Math.max(.2,Math.min(1,(scroll.current?.clientWidth||680)/720)));scroll.current?.scrollTo({left:0,top:0})}}>Fit page</button><button onClick={onManageInventory}>Create or import page</button></div>
   <WebsiteChildPages project={project} pages={allPages} onSaved={reloadPages}/>
   <p>All {allPages.length} inventory pages · actual saved desktop and mobile designs · scroll horizontally to explore. Select a frame or section to edit its page.</p>
   {error&&<p role="alert">{error}</p>}
   <nav aria-label="Canvas page navigation" className="design-canvas-toolbar">{ordered.map(p=><button key={p.id} onClick={()=>{const element=scroll.current?.querySelector('[data-page="'+p.id+'"]');element?.scrollIntoView({block:'nearest',inline:'start'})}}>{p.title||p.path}</button>)}</nav>
   <div className="design-canvas-scroll" ref={scroll}><div className="design-canvas-pages" style={{zoom}}>{ordered.map(page=><div key={page.id+':'+refresh} data-page={page.id}><CanvasPage project={project} page={page} parent={labels.get(tree?.placements?.[page.id])} onSelect={(id,section)=>selectPage({page:id,section})}/></div>)}</div></div>
   {!allPages.length&&<p>No inventory pages yet. Create a page to begin the website canvas.</p>}
  </div>
 </section>
}

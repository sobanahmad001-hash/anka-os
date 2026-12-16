import {useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase.js'
import WorkshopFilePicker from './WorkshopFilePicker.jsx'
import {composeArtwork} from '../data/sphereArtwork.js'

const button='workspace-button'
const defaults={x:8,y:10,width:84,height:32,color:'#ffffff',font:'Arial',align:'left'}
const wrap={display:'flex',flexWrap:'wrap',gap:10,alignItems:'center'}
const fileData=file=>new Promise((resolve,reject)=>{
 const r=new FileReader()
 r.onload=()=>resolve(r.result.split(',')[1])
 r.onerror=()=>reject(Error('Read failed.'))
 r.readAsDataURL(file)
})
async function call(project,action,input={}){
 const {data,error}=await supabase.rpc('sphere_artwork',{p_project:project,p_action:action,p_input:input})
 if(error)throw Error(error.message)
 return data
}

export default function Artwork({project,manage=false,onSelect,headline='',revision}){
 const [source,set]=useState(null),[reload,refresh]=useState(0),[error,fail]=useState('')
 useEffect(()=>{
   let alive=true
   set(null);fail('')
   call(project,'list').then(data=>{if(alive)set(data)}).catch(e=>{if(alive)fail(e.message)})
   return ()=>{alive=false}
 },[project,revision,reload])
 return <details className="cp-brief">
  <summary>Approved Figma assets {source?.current?'· '+source.items.length+' templates':''}</summary>
  <button type="button" className={button} onClick={()=>refresh(x=>x+1)}>Reload library</button>
  {error?<p role="alert">{error}</p>:!source?<p>Loading library…</p>:!source.current?<p>A manager must connect Figma and approve the current brand frames.</p>:
   <Editor key={project+'/'+source.brand+'/'+reload} {...{source,project,manage,onSelect,headline}} refresh={()=>refresh(x=>x+1)}/>}
 </details>
}

function Editor({source,project,manage,onSelect,headline,refresh}){
 const [id,pick]=useState(''),[png,image]=useState(null),[photo,setPhoto]=useState(null)
 const [layout,update]=useState(defaults),[title,name]=useState(''),[text,write]=useState(manage?'Sample headline':headline.length<=180?headline:'')
 const [frame,choose]=useState(''),[busy,spin]=useState(false),[error,fail]=useState(''),[ready,show]=useState(false)
 const canvas=useRef(null), epoch=useRef(0), live=useRef(false)
 useEffect(()=>{live.current=true;return ()=>{live.current=false}},[])
 const stamp={id,brand:source.brand}
 function change(fn,value){show(false);fail('');epoch.current++;fn(value)}
 function reset(){change(image,null);setPhoto(null);pick('');choose('');name('');update(defaults)}
 async function run(fn){
  if(busy)return
  spin(true);fail('')
  try{await fn()}catch(e){if(live.current)fail(e.message)}finally{if(live.current)spin(false)}
 }
 function link(node){return 'https://www.figma.com/design/'+source.file+'?node-id='+node.replace(':','-')+'&version-id='+encodeURIComponent(source.version)}
 const previous=source.items.find(t=>t.frame===frame)?.id
 async function select(t){
  reset()
  if(!t)return
  const saved=await call(project,'read',{id:t.id,brand:source.brand})
  const bytes=Uint8Array.from(atob(saved.png),c=>c.charCodeAt(0))
  pick(t.id);name(t.title);choose(t.frame);image(new Blob([bytes],{type:'image/png'}));update(saved.layout)
 }
 async function preview(){
  const n=epoch.current
  show(false)
  await composeArtwork(canvas.current,png,layout,text,photo)
  if(live.current&&epoch.current===n)show(true)
 }
 async function use(){
  const n=epoch.current
  const blob=await new Promise(resolve=>canvas.current.toBlob(resolve,'image/png'))
  if(!blob)throw Error('Unable to render PNG.')
  const current=await call(project,'list')
  if(!current.current||current.brand!==source.brand||!current.items.some(t=>t.id===id))throw Error('Template changed. Reload the library.')
  if(live.current&&n===epoch.current)onSelect(new File([blob],'Artwork-v'+source.brand+'-'+id+'.png',{type:'image/png'}))
 }
 async function approve(){
  const n=epoch.current
  if(!window.confirm('Approve this exported PNG and text area for reuse? Preview text and photos will be excluded.'))return
  const bytes=await fileData(png)
  if(!live.current||epoch.current!==n)return
  await call(project,'approve',{brand:source.brand,frame,title,layout,previous,confirmed:true,png:bytes})
  refresh()
 }
 return <fieldset disabled={busy} className="space-y-3">
  <p>Brand v{source.brand} · {source.guide}</p>
  <div style={wrap}>{source.frames.map(f=><a key={f.id} href={link(f.id)} target="_blank" rel="noreferrer">{f.name} ↗</a>)}</div>
  <label>Template <select value={id} onChange={e=>{const t=source.items.find(v=>v.id===e.target.value);run(()=>select(t))}}>
   <option value="">{manage?'Add an export':'Choose artwork'}</option>
   {source.items.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
  </select></label>
  {manage&&<>
   <p>Export the approved frame as PNG without the headline. Leave transparent areas for photos. Maximum 2 MB.</p>
   <div style={wrap}>
    <label>Source frame <select value={frame} disabled={!!id} onChange={e=>change(choose,e.target.value)}>
     <option value="">Choose source</option>{source.frames.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
    </select></label>
    <input placeholder="Template name" aria-label="Template name" value={title} maxLength={100} onChange={e=>change(name,e.target.value)}/>
    <input key={id} type="file" accept="image/png" aria-label="Figma export" onChange={e=>{
     const f=e.target.files[0];change(image,null)
     if(f?.type==='image/png'&&f.size<=2097152)image(f)
     else fail('Choose a PNG up to 2 MB.')
    }}/>
   </div>
   <div style={wrap}>
    {['x','y','width','height'].map(k=><label key={k}>{k} % <input style={{width:65}} type="number" min={0} max={100}
     value={layout[k]} onChange={e=>change(update,{...layout,[k]:Math.round(Number(e.target.value))})}/></label>)}
    <input aria-label="Headline colour" type="color" value={layout.color} onChange={e=>change(update,{...layout,color:e.target.value})}/>
    {Object.entries({font:['Arial','Trebuchet MS','Verdana','Georgia','Plus Jakarta Sans','Valley Sans'],align:['left','center','right']}).map(([k,items])=>
     <select key={k} value={layout[k]} aria-label={k} onChange={e=>change(update,{...layout,[k]:e.target.value})}>{items.map(v=><option key={v}>{v}</option>)}</select>)}
   </div>
  </>}
  {png&&<>
   {!manage&&headline.length>180&&<p>Choose a headline from the approved copy. The full text exceeds 180 characters.</p>}
   <label>{manage?'Preview headline':'Headline'}<textarea rows={3} value={text} maxLength={180} onChange={e=>change(write,e.target.value)}/></label>
   {!manage&&<><p>Optional background for transparent templates</p><WorkshopFilePicker reuse photosOnly projectId={project} onSelect={f=>{
    if(!['image/png','image/jpeg'].includes(f.type)){fail('Choose a still image.');return}
    change(setPhoto,f)
   }}/>{photo&&<button type="button" className={button} onClick={()=>change(setPhoto,null)}>Remove photo</button>}</>}
   <canvas ref={canvas} style={{display:ready?'block':'none',width:'100%',maxWidth:440}}/>
   <div style={wrap}>
    <button type="button" className={button} onClick={()=>run(preview)}>Preview artwork</button>
    {ready&&(manage?<button type="button" disabled={!frame||!title.trim()} className={button} onClick={()=>run(approve)}>{previous?'Replace approved template':'Approve template'}</button>:
     <button type="button" className={button} onClick={()=>run(use)}>Attach PNG to draft</button>)}
    {manage&&id&&<button type="button" className={button} onClick={()=>run(async()=>{
     if(window.confirm('Retire this template?')){await call(project,'retire',stamp);refresh()}
    })}>Retire template</button>}
   </div>
  </>}
  {error&&<p role="alert">{error}</p>}
 </fieldset>
}

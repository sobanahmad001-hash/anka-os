import {useEffect,useState} from 'react'
import {websiteMediaLibrary} from '../data/websiteMediaLibrary.js'
import {imagePlacementIdentity} from '../data/websiteImagePlacement.js'

export default function WebsiteMediaLibrary({project,page,row,slots,placements,onSaved}){
 const [text,setText]=useState(''),[search,setSearch]=useState(''),[offset,setOffset]=useState(0),[library,setLibrary]=useState(null)
 const [photo,setPhoto]=useState(null),[preview,setPreview]=useState(''),[slot,setSlot]=useState(slots[0]?.key||'')
 const [alt,setAlt]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[attempt,reload]=useState(0)
 useEffect(()=>{
  const abort=new AbortController()
  setLibrary(null);setMessage('')
  websiteMediaLibrary(project,page,row,'list',{search,offset},abort.signal)
   .then(data=>{if(!abort.signal.aborted)setLibrary(data)}).catch(e=>{if(!abort.signal.aborted)setMessage(e.message)})
  return ()=>abort.abort()
 },[project,page,row,search,offset,attempt])
 useEffect(()=>{
  const abort=new AbortController();let objectUrl
  setPreview('')
  if(photo)websiteMediaLibrary(project,page,row,'preview',{attachment_id:photo.attachment_id,image_checksum:photo.checksum},abort.signal)
   .then(blob=>{if(!abort.signal.aborted){objectUrl=URL.createObjectURL(blob);setPreview(objectUrl)}})
   .catch(e=>{if(!abort.signal.aborted)setMessage(e.message)})
  return ()=>{abort.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)}
 },[photo,project,page,row])
 async function select(){
  if(!photo||!preview||!slot||!alt.trim()||busy)return
  setBusy(true);setMessage('')
  try{
   const saved=await websiteMediaLibrary(project,page,row,'select',{attachment_id:photo.attachment_id,image_checksum:photo.checksum,
    media_key:slot,alt_text:alt.trim(),previous:imagePlacementIdentity(placements.find(p=>p.media_key===slot))})
   onSaved(saved);setMessage('Existing WordPress photo selected.');setPhoto(null)
  }catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 return <section aria-label="WordPress media library" className="space-y-2">
  <h5>WordPress media library</h5>
  <form onSubmit={e=>{e.preventDefault();setOffset(0);setSearch(text.trim());reload(n=>n+1)}}><label>Find photos <input value={text} maxLength={120} onChange={e=>setText(e.target.value)}/></label> <button className="workspace-button">Search</button></form>
  {!library&&!message&&<p>Loading eligible photos…</p>}
  {library&&<><ul>{library.items.map(item=><li key={item.attachment_id}><button type="button" className="workspace-button" onClick={()=>{setMessage('');setPhoto(item);setAlt(item.alt||'')}}>{item.title||'Untitled image'} · #{item.attachment_id}</button></li>)}</ul>
  {!library.items.length&&<p>No eligible PNG or JPEG photos in these results.</p>}
  {offset>0&&<button type="button" onClick={()=>setOffset(Math.max(0,offset-12))}>Previous photos</button>}
  {library.has_more&&<button type="button" onClick={()=>setOffset(offset+12)}>More photos</button>}</>}
  {photo&&<fieldset disabled={busy}>{preview?<img src={preview} alt={photo.alt||photo.title} style={{maxWidth:'min(100%,28rem)',height:'auto'}}/>:<p>Verifying original photo…</p>}
   <label className="block">Placement <select value={slot} onChange={e=>setSlot(e.target.value)}>{slots.map(s=><option key={s.key} value={s.key}>{s.key}</option>)}</select></label>
   <label className="block">Placement alt text <input value={alt} maxLength={300} onChange={e=>setAlt(e.target.value)}/></label>
   <button type="button" className="workspace-button" disabled={!preview||!alt.trim()} onClick={select}>Use existing WordPress photo</button></fieldset>}
  {message&&<p role="status">{message}</p>}
 </section>
}

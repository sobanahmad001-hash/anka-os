import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'

// Only the reduced browser preview is encoded here. The build keeps the approved
// version ID and WordPress receives the verified, full-resolution original.
async function readOriginal(project,photo,signal) {
 const {data,error}=await supabase.functions.invoke('project-figma',{body:{
  action:'workshop-photo',org:project.organization_id,project:project.id,version_id:photo.version_id,page_id:photo.page_id
 },signal})
 if(error||!(data instanceof Blob))throw Error('An approved Workshop original could not be reopened.')
 return data
}
async function playableVideo(project,clip,signal) {
 const data=await readOriginal(project,clip,signal)
 if(data.size!==clip.byte_length)throw Error('The shared video size changed.')
 const file=new Blob([data],{type:'video/mp4'}),url=URL.createObjectURL(file),video=document.createElement('video')
 try{
  await new Promise((resolve,reject)=>{
   if(signal.aborted)return reject(Error('Preview closed'))
   const stop=()=>finish(false)
   const timer=setTimeout(stop,12000)
   function finish(ok){clearTimeout(timer);signal.removeEventListener('abort',stop);video.onloadeddata=null;video.onerror=null
    if(ok)resolve();else reject(Error('This clip could not be played. Choose a browser-compatible MP4.'))}
   signal.addEventListener('abort',stop,{once:true})
   video.preload='auto';video.onloadeddata=()=>finish(video.videoWidth>0&&video.videoHeight>0&&Number.isFinite(video.duration)&&video.duration>0)
   video.onerror=stop;video.src=url
  })
  return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Could not read the video'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(file)})
 }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url)}
}
async function thumbnail(project,photo,signal) {
 const data=await readOriginal(project,photo,signal)
 const bitmap=await createImageBitmap(data)
 try {
  const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(bitmap.width*scale))
  canvas.height=Math.max(1,Math.round(bitmap.height*scale))
  const ctx=canvas.getContext('2d')
  if(!ctx)throw Error('Image preview is unavailable in this browser.')
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/png').split(',')[1]
 } finally {bitmap.close()}
}

export function useWorkshopPhotos(project,build,onReady) {
 const [result,setResult]=useState(null)
 useEffect(()=>{
  const controller=new AbortController()
  const photos=[...new Map(build.assets.filter(a=>a.workshop).map(a=>[a.workshop.version_id,a.workshop])).values()]
  if(!photos.length){onReady?.(true);return}
  onReady?.(false)
  ;(async()=>{
   const bytes=new Map()
   for(const photo of photos){
    if(controller.signal.aborted)return
    bytes.set(photo.version_id,await (photo.mime_type==='video/mp4'?playableVideo:thumbnail)(project,photo,controller.signal))
   }
   if(!controller.signal.aborted){
    const assets=build.assets.map(a=>a.workshop?{...a,bytes_base64:bytes.get(a.workshop.version_id)}:a)
    setResult({source:build,preview:{...build,assets}});onReady?.(true)
   }
  })().catch(error=>{if(!controller.signal.aborted)setResult({source:build,error:error.message})})
  return ()=>controller.abort()
 },[build,project.id,project.organization_id,onReady])
 if(!build.assets.some(a=>a.workshop))return {preview:build}
 return result?.source===build?result:{loading:true}
}

function PageClips({project,pageId,onSelect,selected,disabled}) {
 const [items,setItems]=useState(null),[error,setError]=useState(''),[pending,setPending]=useState(false),[choice,setChoice]=useState('')
 const scope={p_org:project.organization_id,p_project:project.id,p_page:pageId}
 async function load(){setPending(true);setError('');try{
  const {data,error}=await supabase.rpc('website_workshop_videos',scope)
  if(error)throw error
  setItems(data||[])
 }catch(e){setError(e.message)}finally{setPending(false)}}
 async function select(){const item=items.find(c=>c.output_id===choice)
  if(!item||pending)return
  setPending(true);setError('')
  try{
   let version=item.version_id
   if(!version){const {data,error}=await supabase.rpc('share_website_workshop_video',{...scope,p_job:item.job_id,p_output:item.output_id,p_checksum:item.checksum});if(error)throw error;version=data
    setItems(old=>old.map(r=>r.output_id===item.output_id?{...r,version_id:version}:r))}
   onSelect(version)
  }catch(e){setError(e.message)}finally{setPending(false)}
 }
 return <div>{selected?<><p>Shared MP4 selected · the image above is its poster.</p><button type="button" disabled={disabled} onClick={()=>onSelect(null)}>Use image only</button></>:
  !items?<button type="button" disabled={disabled||pending} onClick={load}>Add a Workshop video using this poster</button>:<>
   <label>Workshop MP4 (up to 10 MiB)<select value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Choose a clip</option>{items.map(c=><option key={c.output_id} value={c.output_id}>{c.name} · {Math.ceil(Number(c.byte_size)/1024)} KB{c.version_id?' · shared with page':''}</option>)}</select></label>
   {!items.length&&<p>No eligible MP4 originals. Create a clip in the project’s Marketing Workshop first.</p>}
   <button type="button" disabled={disabled||pending||!choice} onClick={select}>{items.find(i=>i.output_id===choice)?.version_id?'Use selected clip':'Share clip for this page’s review'}</button></>}
   {error&&<p role="alert">{error}</p>}</div>
}

export default function FigmaWorkshopMedia({project,slots,pages,photos,more,busy,onMore,mappings,onChange}) {
 const [download,setDownload]=useState(''),[error,setError]=useState('')
 async function saveOriginal(id){
  const photo=photos.find(p=>p.version_id===id)
  if(!photo||download)return
  setDownload(id);setError('')
  try{
   const blob=await readOriginal(project,photo)
   const url=URL.createObjectURL(blob)
   const anchor=document.createElement('a')
   anchor.href=url;anchor.download=(photo.name.replace(/[^\w -]+/g,'').trim()||'Workshop image')+' v'+photo.version_number+'.png'
   anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch(e){setError(e.message)}finally{setDownload('')}
 }
 return <section aria-label="Images for the WordPress build">
  <h4>Page media</h4>
  {!slots.some(p=>p.slots.length)?<p>These frames contain no image layers.</p>:<>
   <p>Select a Workshop original to use in a Figma image layer. Each selection follows this page into its WordPress draft.</p>
   {!photos.length&&<p>No approved Workshop PNGs are available for this project. You can keep the images in Figma.</p>}
   {slots.map(p=><fieldset key={p.page_id} disabled={busy}><legend>{pages.find(row=>row.id===p.page_id)?.title}</legend>
    {p.slots.map(slot=>{const selected=mappings.find(m=>m.page_id===p.page_id)?.workshop_media?.[slot.id]
     return <div key={slot.id}>{slot.plate_node_id&&<p>Photo background · Select the approved 1× PNG of Figma layer {slot.plate_node_id}, including its crop and overlays.</p>}<label className="block">{slot.breakpoint==='mobile'?'Mobile':'Desktop'} · {slot.name}
     <select className="block w-full" value={selected?.version_id||''}
      onChange={e=>onChange(p.page_id,slot.id,e.target.value?{...selected,version_id:e.target.value,alt:slot.plate_node_id?'':selected?.alt??slot.name}:null)}>
      <option value="">Use Figma image</option>
      {photos.map(photo=><option key={photo.version_id} value={photo.version_id}>{photo.name} · v{photo.version_number}</option>)}
     </select>
    </label>{selected&&!slot.plate_node_id&&<label className="block">Image alt text (leave empty for a decorative image)
      <input value={selected.alt} maxLength={300} onChange={e=>onChange(p.page_id,slot.id,{...selected,alt:e.target.value})}/>
    </label>}{selected&&<><button type="button" disabled={!!download} onClick={()=>saveOriginal(selected.version_id)}>Download original for Figma</button>
    {!slot.plate_node_id&&<PageClips project={project} pageId={p.page_id} selected={selected.video_version_id} disabled={busy} onSelect={id=>{const next={...selected};if(id)next.video_version_id=id;else delete next.video_version_id;onChange(p.page_id,slot.id,next)}}/>}</>}</div>})}
   </fieldset>)}
   {more&&<button disabled={busy} onClick={onMore}>Load more approved images</button>}
  </>}{error&&<p role="alert">{error}</p>}
 </section>
}

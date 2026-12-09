import {CAROUSEL_CANVASES,carouselDimensions,IMAGE_ASPECTS,imageCropRect,renderImageEdit} from '../data/creativeImageEdit.js'
import {useEffect,useRef,useState} from 'react'
import {animatedGif,carouselArchive,compositionFrames,validateFrames,verifiedFrameBytes} from '../data/creativeAssembly.js'
const defaultFraming={x:.5,y:.5,zoom:1}
function compositionAspect(item){
 const canvas=item?.canvas||item?.frames?.[0]?.canvas
 const match=Object.entries(CAROUSEL_CANVASES).find(([,size])=>canvas?.width*size[1]===canvas?.height*size[0]&&canvas?.width>0)
 const aspect=item?.frames?.[0]?.crop?.aspect
 return match?.[0]||(Object.hasOwn(IMAGE_ASPECTS,aspect)?aspect:'1:1')
}
function compositionScale(item){
 const canvas=item?.canvas||item?.frames?.[0]?.canvas
 return [.5,1].find(scale=>{
  const [width,height]=carouselDimensions(compositionAspect(item),scale)
  return width===canvas?.width&&height===canvas?.height
 })||1
}

function SlidePreview({output,access,signal,edit,index,width,height}){
 const canvas=useRef(null),[image,setImage]=useState(null),[notice,setNotice]=useState('')
 const job=output?.job,id=output?.id,checksum=output?.checksum
 useEffect(()=>{
  let active=true,bitmap
  setImage(null);setNotice('')
  if(!job||!access?.read)return
  async function load(){
   const original=await access.read(job)
   if(!active||signal?.aborted)return
   const exact=original.outputs.find(row=>row.id===id&&row.checksum===checksum)
   if(!exact)throw Error('Original changed')
   const bytes=await verifiedFrameBytes(exact,fetch,signal)
   if(!active||signal?.aborted)return
   bitmap=await createImageBitmap(new Blob([bytes],{type:exact.mime_type}))
   if(active&&!signal?.aborted)setImage(bitmap)
   else bitmap.close()
  }
  load().catch(()=>{if(active&&!signal?.aborted)setNotice('Slide preview unavailable')})
  return ()=>{active=false;bitmap?.close()}
 },[job,id,checksum,access,signal])
 useEffect(()=>{
  if(!image||!canvas.current)return
  const ctx=canvas.current.getContext('2d')
  ctx.clearRect(0,0,width,height)
  ctx.drawImage(image,...imageCropRect(image.width,image.height,edit,[width,height]),0,0,width,height)
 },[image,edit,width,height])
 return <figure><canvas ref={canvas} width={width} height={height} aria-label={'Slide '+index+' preview'} style={{width:'min(100%, 20rem)',height:'auto',border:'1px solid currentColor'}}/>
  <figcaption>{image?'Original '+image.width+' × '+image.height+' px · ':''}Export {width} × {height} px{notice?' · '+notice:''}</figcaption></figure>
}

export default function CreativeAssembly({jobs,access,signal,onSave,recoveryKey,saved=[],initial=null,compact=false,onPendingChange}){
 const [edits,setEdits]=useState(()=>Object.fromEntries((initial?.frames||[]).filter(f=>f.crop).map(f=>[f.output_id,f.crop]))),[selected,setSelected]=useState(()=>initial?.frames?.map(f=>f.output_id)||[]),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[preview,setPreview]=useState(null),[delay,setDelay]=useState(initial?.delay_ms||1000)
 const alive=useRef(true),flight=useRef(false),objectUrl=useRef(null)
 const [title,setTitle]=useState(initial?.title||''),[format,setFormat]=useState(initial?.format||'carousel'),[saving,setSaving]=useState(false),[freezeEdits,setFreezeEdits]=useState(false)
 const [aspect,setAspect]=useState(()=>compositionAspect(initial))
 const [scale,setScale]=useState(()=>compositionScale(initial))
 const [width,height]=carouselDimensions(aspect,scale)
 const canvas={width,height}
 const slideEdit=id=>({...defaultFraming,...edits[id],aspect})
 const recovered=useRef(null)
 if(recovered.current===null){try{recovered.current=recoveryKey?JSON.parse(sessionStorage.getItem(recoveryKey)||'false'):false}catch{recovered.current=false}}
 const request=useRef(recovered.current?.requestId||(initial?.format==='carousel'?null:initial?.id)||null)
 useEffect(()=>{const value=recovered.current;if(value?.requestId&&Array.isArray(value.frames)){setSelected(value.frames.map(frame=>frame.output_id));setEdits(Object.fromEntries(value.frames.filter(frame=>frame.crop).map(frame=>[frame.output_id,frame.crop])));setAspect(compositionAspect(value));setScale(compositionScale(value));setTitle(value.title);setFormat(value.format);setDelay(value.delay);setFreezeEdits(true);onPendingChange?.(true);setNotice('Recovered the original save request. Reload its originals and retry without changing the composition.')}},[])
 function forget(){request.current=null;recovered.current=false;if(recoveryKey)sessionStorage.removeItem(recoveryKey)}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(objectUrl.current)URL.revokeObjectURL(objectUrl.current)}},[])
 function change(next){if(flight.current||saving||freezeEdits)return;forget();setSelected(next);setPreview(null);if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);objectUrl.current=null}
 const options=jobs.filter(job=>job.status==='ready').flatMap(job=>(job.outputs||[]).filter(output=>(format==='video'?['video/mp4','video/quicktime']:['image/png','image/jpeg']).includes(output.mime_type)).map(output=>({...output,job})))
 async function assemble(kind){
  if(flight.current||signal?.aborted)return
  flight.current=true;setBusy(true);setNotice('')
  try{
   const frames=kind==='still'?compositionFrames(selected.map(id=>options.find(row=>row.id===id)),'still'):validateFrames(selected.map(id=>options.find(row=>row.id===id)))
   const retained=[]
   for(const frame of frames){const original=await access.read(frame.job);if(signal?.aborted||!alive.current)throw Error('Project changed');const exact=original.outputs.find(item=>item.id===frame.id&&item.checksum===frame.checksum);if(!exact)throw Error('Original changed');retained.push({...exact,bytes:await verifiedFrameBytes(exact,fetch,signal)})}
   for(let i=0;i<retained.length;i++){const edit=kind==='carousel'?slideEdit(retained[i].id):edits[retained[i].id];if(edit)retained[i]=await renderImageEdit(retained[i],edit,signal,kind==='carousel'?[width,height]:undefined)}
   let bytes,mime,name
   if(kind==='still'){bytes=retained[0].bytes;mime=retained[0].mime_type;name='creative.'+(mime==='image/png'?'png':'jpg')}
   else if(kind==='carousel'){bytes=carouselArchive(retained,canvas);mime='application/zip';name='carousel.zip'}
   else{
    const decoded=[]
    for(const frame of retained){const bitmap=await createImageBitmap(new Blob([frame.bytes],{type:frame.mime_type}));try{const canvas=document.createElement('canvas');canvas.width=600;canvas.height=600;const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,600,600);const scale=Math.min(600/bitmap.width,600/bitmap.height);ctx.drawImage(bitmap,(600-bitmap.width*scale)/2,(600-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);decoded.push(ctx.getImageData(0,0,600,600).data)}finally{bitmap.close()}}
    bytes=animatedGif(decoded,{width:600,height:600,delay});mime='image/gif';name='creative.gif'
   }
   if(signal?.aborted||!alive.current)throw Error('Project changed')
   if(objectUrl.current)URL.revokeObjectURL(objectUrl.current)
   objectUrl.current=URL.createObjectURL(new Blob([bytes],{type:mime}));setPreview({url:objectUrl.current,mime,name});setNotice('Export prepared from the retained originals. No generation submitted.')
  }catch(error){if(alive.current&&!signal?.aborted)setNotice(error.message)}finally{flight.current=false;if(alive.current)setBusy(false)}
 }
 if(signal?.aborted)return null
 return <section aria-label="Assemble creative">{!compact&&<h3>Save or assemble creative</h3>}{!compact&&<p>Link one original, or choose 2–10 saved stills for a carousel or GIF. GIFs use a 600 × 600 white canvas and reduced colours; original files remain unchanged.</p>}
 {onSave&&<fieldset disabled={saving||busy}><legend>Saved composition</legend><label>Title <input disabled={freezeEdits} value={title} maxLength={180} onChange={e=>{forget();setTitle(e.target.value)}}/></label><label>Format <select disabled={freezeEdits} value={format} onChange={e=>{change([]);setFormat(e.target.value)}}><option value="still">Still</option>{!compact&&<option value="video">Reel / video original</option>}<option value="carousel">Carousel</option><option value="gif">GIF</option></select></label><button type="button" disabled={!title.trim()||selected.length<(['still','video'].includes(format)?1:2)} onClick={async()=>{if(saving)return;setSaving(true);try{const legacyRetry=Boolean(recovered.current?.requestId)&&recovered.current.requestId===request.current&&!recovered.current.canvas;const frames=compositionFrames(selected.map(id=>options.find(row=>row.id===id)),format).map(row=>({job_id:row.job.id,output_id:row.id,checksum:row.checksum,...(format==='carousel'&&!legacyRetry?{crop:slideEdit(row.id),canvas}:edits[row.id]?{crop:edits[row.id]}:{})}));request.current??=crypto.randomUUID();const payload={requestId:request.current,title:title.trim(),format,frames,delay,...(format==='carousel'&&!legacyRetry?{canvas}:{})};if(recovered.current?.requestId===request.current&&JSON.stringify(recovered.current)!==JSON.stringify(payload))throw Error('Recovered original identity changed. Reopen the saved original before retrying.');recovered.current=payload;setFreezeEdits(true);onPendingChange?.(true);if(recoveryKey)sessionStorage.setItem(recoveryKey,JSON.stringify(payload));await onSave(payload);setFreezeEdits(false);onPendingChange?.(false);if(alive.current)setNotice('Composition and campaign link saved. Retrying preserves this record.')}catch(error){if(alive.current)setNotice(error.message)}finally{if(alive.current)setSaving(false)}}}>Save composition</button></fieldset>}
 {saved.map(item=><button key={item.id} type="button" disabled={freezeEdits||busy||saving} onClick={()=>{change(item.frames.map(frame=>frame.output_id));setEdits(Object.fromEntries(item.frames.filter(frame=>frame.crop).map(frame=>[frame.output_id,frame.crop])));setAspect(compositionAspect(item));setScale(compositionScale(item));setTitle(item.title);setFormat(item.format);setDelay(item.delay_ms);request.current=item.format==='carousel'?null:item.id}}>{item.title} · {item.format} · Reopen</button>)}
 <select aria-label="Add retained still" value="" disabled={freezeEdits||busy||saving||selected.length>=(['still','video'].includes(format)?1:10)} onChange={e=>{if(e.target.value)change([...selected,e.target.value])}}><option value="">Add an original</option>{options.filter(row=>!selected.includes(row.id)).map(row=><option key={row.id} value={row.id}>{row.id} · {row.mime_type}</option>)}</select>
 {format==='carousel'&&<fieldset disabled={freezeEdits||busy||saving}><legend>Slide canvas</legend><label>Aspect ratio <select value={aspect} disabled={freezeEdits||busy||saving} onChange={event=>{forget();setPreview(null);setAspect(event.target.value)}}>
  {Object.keys(CAROUSEL_CANVASES).map(ratio=><option key={ratio} value={ratio}>{ratio}</option>)}
 </select></label><label>Export resolution <select value={scale} onChange={event=>{forget();setPreview(null);setScale(Number(event.target.value))}}>
  {[.5,1].map(level=><option key={level} value={level}>{carouselDimensions(aspect,level).join(' × ')} px</option>)}
 </select></label></fieldset>}
 <ol>{selected.map((id,index)=><li key={id}>{!compact&&id} {format!=='video'&&<fieldset disabled={freezeEdits||busy||saving}><legend>Slide {index+1} framing</legend>{format==='carousel'?<SlidePreview output={options.find(row=>row.id===id)} access={access} signal={signal} edit={slideEdit(id)} width={width} height={height} index={index+1}/>:<label>Crop <select value={edits[id]?.aspect||''} onChange={e=>{forget();setPreview(null);setEdits(old=>({...old,[id]:e.target.value?{aspect:e.target.value,x:.5,y:.5,zoom:1}:null}))}}><option value="">Original framing</option>{Object.keys(IMAGE_ASPECTS).map(r=><option key={r} value={r}>{r}</option>)}</select></label>}{(format==='carousel'||edits[id])&&['x','y','zoom'].map(axis=><label key={axis}>{axis==='x'?'Horizontal':axis==='y'?'Vertical':'Zoom'}<input type="range" min={axis==='zoom'?1:0} max={axis==='zoom'?4:1} step="0.01" value={(edits[id]||defaultFraming)[axis]} onChange={e=>{forget();setPreview(null);setEdits(old=>({...old,[id]:{...defaultFraming,...old[id],[axis]:Number(e.target.value)}}))}}/></label>)}</fieldset>} <button type="button" disabled={freezeEdits||busy||index===0} onClick={()=>{const next=[...selected];[next[index-1],next[index]]=[next[index],next[index-1]];change(next)}}>Move earlier</button><button type="button" disabled={freezeEdits||busy} onClick={()=>change(selected.filter(value=>value!==id))}>Remove</button></li>)}</ol>
 {(!compact||format==='gif')&&<label>GIF frame duration (milliseconds) <input type="number" min="100" max="10000" step="100" value={delay} disabled={freezeEdits||busy||saving} onChange={e=>{forget();setDelay(Number(e.target.value));setPreview(null)}}/></label>}
 {(!compact||format==='still')&&<button type="button" disabled={busy||saving||format!=='still'||selected.length!==1} onClick={()=>assemble('still')}>Preview image edit</button>}
 {(!compact||format==='carousel')&&<button type="button" disabled={busy||saving||format!=='carousel'||selected.length<2} onClick={()=>assemble('carousel')}>Prepare ordered ZIP</button>}{(!compact||format==='gif')&&<button type="button" disabled={busy||selected.length<2} onClick={()=>assemble('gif')}>Prepare GIF preview</button>}
 {preview&&<div>{preview.mime.startsWith('image/')&&<img src={preview.url} alt="Assembled animated creative preview" style={{maxWidth:'100%',width:320}}/>}<a href={preview.url} download={preview.name}>Download {preview.name}</a></div>}{notice&&<p role="status">{notice}</p>}
 </section>
}

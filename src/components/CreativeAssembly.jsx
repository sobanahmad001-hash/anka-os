import {IMAGE_ASPECTS,renderImageEdit} from '../data/creativeImageEdit.js'
import {useEffect,useRef,useState} from 'react'
import {animatedGif,carouselArchive,compositionFrames,validateFrames,verifiedFrameBytes} from '../data/creativeAssembly.js'
export default function CreativeAssembly({jobs,access,signal,onSave,recoveryKey,saved=[]}){
 const [edits,setEdits]=useState({}),[selected,setSelected]=useState([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[preview,setPreview]=useState(null),[delay,setDelay]=useState(1000)
 const alive=useRef(true),flight=useRef(false),objectUrl=useRef(null)
 const [title,setTitle]=useState(''),[format,setFormat]=useState('carousel'),[saving,setSaving]=useState(false)
 const recovered=useRef(null)
 if(recovered.current===null){try{recovered.current=recoveryKey?JSON.parse(sessionStorage.getItem(recoveryKey)||'false'):false}catch{recovered.current=false}}
 const request=useRef(recovered.current?.requestId||null)
 useEffect(()=>{const value=recovered.current;if(value?.requestId&&Array.isArray(value.frames)){setSelected(value.frames.map(frame=>frame.output_id));setEdits(Object.fromEntries(value.frames.filter(frame=>frame.crop).map(frame=>[frame.output_id,frame.crop])));setTitle(value.title);setFormat(value.format);setDelay(value.delay);setNotice('Recovered the original save request. Reload its originals and retry without changing the composition.')}},[])
 function forget(){request.current=null;recovered.current=false;if(recoveryKey)sessionStorage.removeItem(recoveryKey)}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(objectUrl.current)URL.revokeObjectURL(objectUrl.current)}},[])
 function change(next){if(flight.current||saving)return;forget();setSelected(next);setPreview(null);if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);objectUrl.current=null}
 const options=jobs.filter(job=>job.status==='ready').flatMap(job=>(job.outputs||[]).filter(output=>(format==='video'?['video/mp4','video/quicktime']:['image/png','image/jpeg']).includes(output.mime_type)).map(output=>({...output,job})))
 async function assemble(kind){
  if(flight.current||signal?.aborted)return
  flight.current=true;setBusy(true);setNotice('')
  try{
   const frames=kind==='still'?compositionFrames(selected.map(id=>options.find(row=>row.id===id)),'still'):validateFrames(selected.map(id=>options.find(row=>row.id===id)))
   const retained=[]
   for(const frame of frames){const original=await access.read(frame.job);if(signal?.aborted||!alive.current)throw Error('Project changed');const exact=original.outputs.find(item=>item.id===frame.id&&item.checksum===frame.checksum);if(!exact)throw Error('Original changed');retained.push({...exact,bytes:await verifiedFrameBytes(exact,fetch,signal)})}
   for(let i=0;i<retained.length;i++){const edit=edits[retained[i].id];if(edit)retained[i]=await renderImageEdit(retained[i],edit,signal)}
   let bytes,mime,name
   if(kind==='still'){bytes=retained[0].bytes;mime=retained[0].mime_type;name='creative.'+(mime==='image/png'?'png':'jpg')}
   else if(kind==='carousel'){bytes=carouselArchive(retained);mime='application/zip';name='carousel.zip'}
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
 return <section aria-label="Assemble creative"><h3>Save or assemble creative</h3><p>Link one original, or choose 2–10 saved stills for a carousel or GIF. GIFs use a 600 × 600 white canvas and reduced colours; original files remain unchanged.</p>
 {onSave&&<fieldset disabled={saving||busy}><legend>Saved composition</legend><label>Title <input value={title} maxLength={180} onChange={e=>{forget();setTitle(e.target.value)}}/></label><label>Format <select value={format} onChange={e=>{change([]);setFormat(e.target.value)}}><option value="still">Still</option><option value="video">Reel / video original</option><option value="carousel">Carousel</option><option value="gif">GIF</option></select></label><button type="button" disabled={!title.trim()||selected.length<(['still','video'].includes(format)?1:2)} onClick={async()=>{if(saving)return;setSaving(true);try{const frames=compositionFrames(selected.map(id=>options.find(row=>row.id===id)),format).map(row=>({job_id:row.job.id,output_id:row.id,checksum:row.checksum,...(edits[row.id]?{crop:edits[row.id]}:{})}));request.current??=crypto.randomUUID();const payload={requestId:request.current,title:title.trim(),format,frames,delay};if(recovered.current?.requestId===request.current&&JSON.stringify(recovered.current)!==JSON.stringify(payload))throw Error('Recovered original identity changed. Reopen the saved original before retrying.');recovered.current=payload;if(recoveryKey)sessionStorage.setItem(recoveryKey,JSON.stringify(payload));await onSave(payload);if(alive.current)setNotice('Composition and campaign link saved. Retrying preserves this record.')}catch(error){if(alive.current)setNotice(error.message)}finally{if(alive.current)setSaving(false)}}}>Save composition</button></fieldset>}
 {saved.map(item=><button key={item.id} type="button" disabled={busy||saving} onClick={()=>{change(item.frames.map(frame=>frame.output_id));setEdits(Object.fromEntries(item.frames.filter(frame=>frame.crop).map(frame=>[frame.output_id,frame.crop])));setTitle(item.title);setFormat(item.format);setDelay(item.delay_ms);request.current=item.id}}>{item.title} · {item.format} · Reopen</button>)}
 <select aria-label="Add retained still" value="" disabled={busy||saving||selected.length>=(['still','video'].includes(format)?1:10)} onChange={e=>{if(e.target.value)change([...selected,e.target.value])}}><option value="">Add an original</option>{options.filter(row=>!selected.includes(row.id)).map(row=><option key={row.id} value={row.id}>{row.id} · {row.mime_type}</option>)}</select>
 <ol>{selected.map((id,index)=><li key={id}>{id} {format!=='video'&&<fieldset disabled={busy||saving}><legend>Slide {index+1} framing</legend><label>Crop <select value={edits[id]?.aspect||''} onChange={e=>{forget();setPreview(null);setEdits(old=>({...old,[id]:e.target.value?{aspect:e.target.value,x:.5,y:.5,zoom:1}:null}))}}><option value="">Original framing</option>{Object.keys(IMAGE_ASPECTS).map(r=><option key={r} value={r}>{r}</option>)}</select></label>{edits[id]&&['x','y','zoom'].map(axis=><label key={axis}>{axis==='x'?'Horizontal':axis==='y'?'Vertical':'Zoom'}<input type="range" min={axis==='zoom'?1:0} max={axis==='zoom'?4:1} step="0.01" value={edits[id][axis]} onChange={e=>{forget();setPreview(null);setEdits(old=>({...old,[id]:{...old[id],[axis]:Number(e.target.value)}}))}}/></label>)}</fieldset>} <button type="button" disabled={busy||index===0} onClick={()=>{const next=[...selected];[next[index-1],next[index]]=[next[index],next[index-1]];change(next)}}>Move earlier</button><button type="button" disabled={busy} onClick={()=>change(selected.filter(value=>value!==id))}>Remove</button></li>)}</ol>
 <label>GIF frame duration (milliseconds) <input type="number" min="100" max="10000" step="100" value={delay} disabled={busy||saving} onChange={e=>{forget();setDelay(Number(e.target.value));setPreview(null)}}/></label>
 <button type="button" disabled={busy||saving||format!=='still'||selected.length!==1} onClick={()=>assemble('still')}>Preview image edit</button>
 <button type="button" disabled={busy||saving||format==='video'||selected.length<2} onClick={()=>assemble('carousel')}>Prepare ordered ZIP</button><button type="button" disabled={busy||selected.length<2} onClick={()=>assemble('gif')}>Prepare GIF preview</button>
 {preview&&<div>{preview.mime.startsWith('image/')&&<img src={preview.url} alt="Assembled animated creative preview" style={{maxWidth:'100%',width:320}}/>}<a href={preview.url} download={preview.name}>Download {preview.name}</a></div>}{notice&&<p role="status">{notice}</p>}
 </section>
}

import {useEffect,useRef,useState} from 'react'
import {REEL_MIMES,reelSupport,validateReel,retainReel,renderReel,reelManifest} from '../data/reelAssembly.js'
import './reelAssembly.css'

export default function ReelAssembly({jobs,access,signal,onSave,saved=[],recoveryKey,initial=null,compact=false,onPendingChange,projectOnly=false,defaultAspect='9:16'}){
 const [clips,setClips]=useState(initial?.frames||[]),[title,setTitle]=useState(initial?.title||''),[aspect,setAspect]=useState(initial?.frames?.[0]?.aspect||defaultAspect),[audio,setAudio]=useState(initial?.frames?.[0]?.audio||'preserve'),[busy,setBusy]=useState(false),[freezeEdits,setFreezeEdits]=useState(false),[notice,setNotice]=useState(''),[preview,setPreview]=useState(null)
 const pending=useRef(initial?.id?{requestId:initial.id,title:initial.title,format:'reel',frames:initial.frames,delay:initial.delay_ms}:null),flight=useRef(false),alive=useRef(true),cancel=useRef(null),urls=useRef([])
 const key=recoveryKey?`${recoveryKey}:reel`:null
 const supported=reelSupport(globalThis,{preferMp4:projectOnly})
 useEffect(()=>{
  alive.current=true
  try{const stored=key&&JSON.parse(sessionStorage.getItem(key)||'null');if(stored){validateReel(stored.frames);pending.current=stored;setClips(stored.frames);setAspect(stored.frames[0].aspect);setAudio(stored.frames[0].audio||'silent');setTitle(stored.title);setFreezeEdits(true);onPendingChange?.(true);setNotice('Recovered the exact reel save request. Retry to recover its original version.')}}catch{setNotice('Could not recover the reel draft. Reopen a saved version.')}
  return()=>{alive.current=false;cancel.current?.abort();urls.current.forEach(url=>URL.revokeObjectURL(url))}
 },[key])
 const originals=jobs.filter(job=>job.status==='ready').flatMap(job=>(job.outputs||[]).filter(output=>REEL_MIMES.includes(output.mime_type)).map(output=>({...output,job_id:job.id})))
 const temporary = projectOnly && clips.some(clip => originals.some(row => row.id === clip.output_id && row.local))
 function edit(next){if(flight.current||freezeEdits)return;pending.current=null;if(key)sessionStorage.removeItem(key);setPreview(null);urls.current.forEach(url=>URL.revokeObjectURL(url));urls.current=[];next()}
 function patch(index,values){edit(()=>setClips(old=>old.map((clip,i)=>i===index?{...clip,...values}:clip)))}
 async function run(action){
  if(flight.current||signal?.aborted)return;flight.current=true;setBusy(true);setNotice('');const controller=new AbortController();cancel.current=controller
  const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true})
  try{await action(controller.signal)}catch(error){if(alive.current&&!signal?.aborted)setNotice(error.message)}finally{signal?.removeEventListener('abort',abort);flight.current=false;if(alive.current)setBusy(false)}
 }
 async function save(localSignal){
  if (temporary) throw Error('Download this reel locally, or remove temporary sources before saving.')
  validateReel(clips)
  for(const clip of clips){const original=originals.find(row=>row.id===clip.output_id&&row.job_id===clip.job_id&&row.checksum===clip.checksum);if(!original)throw Error('Reload unchanged originals before saving or retrying')}
  const payload={requestId:pending.current?.requestId||crypto.randomUUID(),title:title.trim(),format:'reel',frames:clips,delay:1000}
  if(!payload.title)throw Error('Name this reel')
  if(pending.current&&JSON.stringify(pending.current)!==JSON.stringify(payload))throw Error('Recovered reel differs from the original request')
  pending.current=payload;setFreezeEdits(true);onPendingChange?.(true);if(key)sessionStorage.setItem(key,JSON.stringify(payload));await onSave(payload);setFreezeEdits(false);onPendingChange?.(false)
  if(projectOnly && key && alive.current && !localSignal.aborted)sessionStorage.removeItem(key)
  if(alive.current&&!localSignal.aborted)setNotice(projectOnly ? 'Reel version saved in this project.' : 'Reel version and campaign link saved. Identical retry reuses this record; editing creates a new version.')
 }
 async function prepare(localSignal){
  const retained=await retainReel(clips,jobs,access,localSignal)
  const result=await renderReel(retained,{signal:localSignal,preferMp4:projectOnly,onProgress:(index,total)=>{if(alive.current)setNotice(`Rendering clip ${index} of ${total}. Keep this tab visible.`)}})
  if(!alive.current||localSignal.aborted)return
  urls.current.forEach(url=>URL.revokeObjectURL(url));const video=URL.createObjectURL(result.blob),manifest=URL.createObjectURL(new Blob([JSON.stringify(reelManifest(title,clips),null,2)],{type:'application/json'}));urls.current=[video,manifest]
  setPreview({video,manifest,...result});setNotice('Reel ready to preview and download. No provider generation submitted.')
 }
 if(signal?.aborted)return null
 return <section className="reel-assembly" aria-label="Create reel">{!compact&&<><h3>Create a reel</h3><p>Arrange 1–10 retained images or video clips, up to 60 seconds. Keep original video audio or choose a silent export. Each source is limited to 30 MB. Saving preserves an immutable editing recipe; exports are prepared locally again when reopened.</p></>}
 <p>{supported?`Browser export available: ${supported.startsWith('video/mp4')?'MP4':'WebM'}. Keep this tab visible while rendering.`:'Reel export is unavailable in this browser. Use current Chrome or Edge with video recording support. You can still save the editing recipe.'}</p>
 {projectOnly && supported?.startsWith('video/webm') && <p>This browser exports WebM only. Convert to MP4 before posting to platforms that require it.</p>}
 <fieldset disabled={busy}><legend>Reel settings</legend>
 <label>Reel title <input disabled={freezeEdits} maxLength={180} value={title} onChange={e=>edit(()=>setTitle(e.target.value))}/></label>
 <label>Reel aspect <select disabled={freezeEdits} value={aspect} onChange={e=>edit(()=>{setAspect(e.target.value);setClips(old=>old.map(clip=>({...clip,aspect:e.target.value})))})}><option value="9:16">Vertical 9:16</option><option value="1:1">Square 1:1</option><option value="16:9">Landscape 16:9</option></select></label>
 <label>Export audio <select disabled={freezeEdits} value={audio} onChange={e=>edit(()=>{setAudio(e.target.value);setClips(old=>old.map(clip=>({...clip,audio:e.target.value})))})}><option value="preserve">Keep original audio</option><option value="silent">Silent</option></select></label>
 <label>Add reel original <select value="" disabled={freezeEdits||clips.length>=10} onChange={e=>{const row=originals.find(item=>item.id===e.target.value);if(row)edit(()=>setClips(old=>[...old,{job_id:row.job_id,output_id:row.id,checksum:row.checksum,aspect,audio,fit:'cover',duration_ms:3000,start_ms:0,caption:''}]))}}><option value="">Choose a retained image or video</option>{originals.filter(row=>!clips.some(clip=>clip.output_id===row.id)).map(row=><option key={row.id} value={row.id}>{projectOnly && row.label || row.id} · {row.mime_type}</option>)}</select></label>
 <ol>{clips.map((clip,index)=><li key={clip.output_id}><p>Clip {index+1}{!compact&&<> · {clip.output_id}</>}</p>
 <label>Replace clip <select disabled={freezeEdits} value={clip.output_id} onChange={e=>{const row=originals.find(item=>item.id===e.target.value);if(row)patch(index,{job_id:row.job_id,output_id:row.id,checksum:row.checksum,start_ms:0})}}>{originals.filter(row=>row.id===clip.output_id||!clips.some(item=>item.output_id===row.id)).map(row=><option key={row.id} value={row.id}>{projectOnly && row.label || row.id} · {row.mime_type}</option>)}</select></label>
 <label>Duration in seconds <input disabled={freezeEdits} type="number" min="1" max="10" step="0.1" value={clip.duration_ms/1000} onChange={e=>patch(index,{duration_ms:Math.round(Number(e.target.value)*1000)})}/></label>
 <label>Video start in seconds <input type="number" min="0" max="300" step="0.1" value={clip.start_ms/1000} onChange={e=>patch(index,{start_ms:Math.round(Number(e.target.value)*1000)})}/></label>
 <label>Framing <select value={clip.fit} onChange={e=>patch(index,{fit:e.target.value})}><option value="cover">Crop to fill (center)</option><option value="contain">Fit with black bars</option></select></label>
 <label>Caption <input maxLength={120} value={clip.caption} onChange={e=>patch(index,{caption:e.target.value})}/></label>
 <button type="button" disabled={index===0} onClick={()=>edit(()=>setClips(old=>{const next=[...old];[next[index-1],next[index]]=[next[index],next[index-1]];return next}))}>Move clip earlier</button>
 <button type="button" onClick={()=>edit(()=>setClips(old=>old.filter((_,i)=>i!==index)))}>Remove clip</button></li>)}</ol>
 {temporary && <p>Reels with local files can be downloaded only. Remove local clips to save a project version.</p>}
 <button type="button" disabled={temporary||!onSave||!title.trim()||!clips.length} onClick={()=>run(save)}>Save reel version</button>
 <button type="button" disabled={!supported||!clips.length} onClick={()=>run(prepare)}>Prepare reel preview</button>
 {saved.filter(item=>item.format==='reel').map(item=><button type="button" key={item.id} onClick={()=>edit(()=>{validateReel(item.frames);setClips(item.frames);setTitle(item.title);setAspect(item.frames[0].aspect);setAudio(item.frames[0].audio||'silent');pending.current={requestId:item.id,title:item.title,format:'reel',frames:item.frames,delay:item.delay_ms}})}>{item.title} · Reopen reel version</button>)}
 </fieldset>
 {busy&&<button type="button" onClick={()=>cancel.current?.abort()}>Cancel reel export</button>}
 {preview&&<div><video controls playsInline src={preview.video} style={{maxWidth:'100%',width:360}} aria-label="Reel preview"/><p>{preview.width} × {preview.height} · {audio==='silent'?'Silent':'Original audio retained where present'}</p><a href={preview.video} download={`reel.${preview.extension}`}>Download reel</a> · <a href={preview.manifest} download="reel-manifest.json">Download reel recipe</a></div>}
 {notice&&<p role="status">{notice}</p>}
 </section>
}

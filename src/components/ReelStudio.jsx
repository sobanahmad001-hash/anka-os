import {useEffect,useRef,useState} from 'react'
import {aspects,animations,masks,isSound,isCopy,types} from '../../supabase/functions/_shared/reelStudio.js'
import {applyEdit,layer,labels,fromPlan,openStudio,inventory,readyForExport,resizeStudio,shiftLayer,sourceKey} from '../data/studioTimeline.js'
import {drawStudio,loadStudio,releaseMedia,seekStudio,playStudio} from '../data/studioRender.js'
import {REEL_MIMES,reelSupport} from '../data/reelAssembly.js'
import './reelStudio.css'

const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
const round=n=>Math.round(n*100)/100
const blank=aspect=>({version:1,aspect,duration:10,background:'#102329',layers:[layer('media',10),layer('text',10,{text:'Your headline'})]})
const stamp=n=>n.toFixed(1)+'s'
const fileTypes=[...REEL_MIMES,'audio/wav','audio/x-wav','audio/mpeg','audio/mp4','audio/aac','audio/ogg']
function Selector({label,value,values,set}){
 return <label>{label}<select value={value} onChange={e=>set(e.target.value)}>{values.map(v=><option key={v}>{v}</option>)}</select></label>
}
function Field({label,value,set,min,max,step=.1}){
 return <label>{label}<input type="number" value={round(value)} min={min} max={max} step={step}
  onChange={e=>set(clamp(Number(e.target.value),min,max))}/></label>
}
function Range({label,value,set,min=0,max=100}){
 return <label>{label} · {round(value)}%<input type="range" min={min} max={max} value={value} onChange={e=>set(Number(e.target.value))}/></label>
}
function restore(key,aspect){
 try{
  const entry=JSON.parse(sessionStorage.getItem(key))
  if(entry?.frames?.[0]?.studio){
   const doc=openStudio(entry.frames,entry.frames[0].sources.map(f=>({...f,id:f.output_id})))
   return {doc,title:entry.title,recovered:true,token:entry.token,index:entry.index}
  }
 }catch{ /* A malformed local snapshot cannot become an executable timeline. */ }
 return {doc:blank(aspect),title:'Untitled reel'}
}
export default function ReelStudio({jobs,access,signal,onSave,saved,scope,aspect,plan,revision,consume,generate,active=true}){
 const key='anka.reels.1/'+scope
 const [first]=useState(()=>restore(key,aspect))
 const [doc,setDoc]=useState(first.doc),[title,name]=useState(first.title)
 const version=useRef(first.token||crypto.randomUUID())
 const [index,select]=useState(first.doc.layers[first.index]?first.index:0),[time,seek]=useState(0),[local,files]=useState([])
 const [busy,working]=useState(''),[notice,note]=useState(first.recovered?'Recovered this session’s timeline.':'')
 const [warning,warn]=useState(''),[video,preview]=useState(null),[undo,history]=useState([])
 const canvas=useRef(null),assets=useRef(new Map()),operation=useRef(null),drag=useRef(null)
 const [loaded,refresh]=useState(0),[endpoint,end]=useState(false),[cacheError,cache]=useState(false)
 const originals=[...jobs.filter(j=>j.status==='ready').flatMap(j=>j.outputs.filter(o=>REEL_MIMES.includes(o.mime_type)).map(o=>({...o,job_id:j.id}))),...local]
 const selected=doc.layers[index],sound=isSound(selected.kind),copy=isCopy(selected.kind)
 const references=JSON.stringify([doc.layers.map(l=>[l.ref,l.trim,l.from,l.to]),originals.map(o=>[sourceKey(o),o.checksum])])
 const attached=originals.filter(o=>isSound(selected.kind)===o.mime_type.startsWith('audio/'))
 const missing=doc.layers.filter(l=>!isCopy(l.kind)&&!originals.some(o=>sourceKey(o)===l.ref)).length
 const exportType=reelSupport(globalThis,{preferMp4:true})
 const playhead=Math.min(time,doc.duration-.001)
 useEffect(()=>()=>{operation.current?.abort()},[])
 useEffect(()=>{if(!active&&['Exporting','Playing'].includes(busy))operation.current?.abort()},[active,busy])
 useEffect(()=>()=>{if(video)URL.revokeObjectURL(video.url)},[video])
 useEffect(()=>{
  const controller=new AbortController()
  function stop(){controller.abort();releaseMedia(assets.current)}
  signal?.addEventListener('abort',stop,{once:true})
  const timer=setTimeout(async()=>{
   try{
    const partial={...doc,layers:doc.layers.map(l=>originals.some(o=>sourceKey(o)===l.ref)?l:{...l,ref:''})}
    const items=await loadStudio(partial,jobs,originals,access,controller.signal)
    if(controller.signal.aborted||signal?.aborted){releaseMedia(items);return}
    assets.current=items;warn('');refresh(v=>v+1)
   }catch(e){if(!controller.signal.aborted)warn(e.message)}
  },220)
  return ()=>{clearTimeout(timer);signal?.removeEventListener('abort',stop);stop()}
 },[references,signal])
 useEffect(()=>{
  if(busy||!canvas.current)return
  const controller=new AbortController()
  const paint=()=>{if(!controller.signal.aborted&&canvas.current)drawStudio(canvas.current,doc,playhead,assets.current)}
  paint()
  seekStudio(assets.current,doc,playhead,controller.signal).then(paint).catch(e=>{if(!controller.signal.aborted)warn(e.message)})
  return ()=>controller.abort()
 },[loaded,playhead,doc,busy])
 useEffect(()=>{
  try{sessionStorage.setItem(key,JSON.stringify({title,index,token:version.current,frames:inventory(doc,originals)}));cache(false)}
  catch{cache(true)}
 },[doc,title,key,references,index])
 function pick(i){
  select(i);end(false)
  const l=doc.layers[i]
  if(l&&(time<l.from||time>=l.to))seek(l.from+Math.min(.6,(l.to-l.from)/2))
 }
 function change(next,i=index,remember=true){
  if(operation.current)return
  if(remember)history(old=>[...old.slice(-24),{doc,title,index,time}])
  version.current=crypto.randomUUID();setDoc(next);select(i);preview(null);note('');seek(t=>Math.min(t,next.duration))
 }
 function patch(changes,remember=true){
  const l={...selected,...changes}
  if(l.to-l.from<.05)return
  change({...doc,layers:doc.layers.map((v,i)=>i===index?l:v)},index,remember)
 }
 function transform(k,v){
  const next={[k+(endpoint?'2':'')]:v}
  if(!endpoint&&selected[k]===selected[k+'2'])next[k+'2']=v
  patch(next)
 }
 function add(kind,duplicate=false){
  if(doc.layers.length>=24)return
  const item=duplicate?{...selected}:layer(kind,doc.duration)
  change({...doc,layers:[...doc.layers,item]},doc.layers.length);end(false)
  seek(item.from+Math.min(.6,(item.to-item.from)/2))
 }
 function reorder(delta){
  const next=doc.layers.slice(),dest=index+delta
  const [item]=next.splice(index,1)
  if(delta!==0)next.splice(dest,0,item)
  change({...doc,layers:next},clamp(dest,0,next.length-1))
 }
 function open(next,title){
  change(next,0);name(title);seek(Math.min(.65,next.duration/2));end(false)
 }
 function undoLast(){
  const previous=undo.at(-1)
  if(!previous)return
  change(previous.doc,previous.index,false);name(previous.title);seek(previous.time);history(undo.slice(0,-1))
 }
 async function run(mode,fn){
  if(operation.current||signal?.aborted)return
  const controller=new AbortController()
  operation.current=controller;working(mode);note('')
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  try{await fn(controller.signal)}
  catch(e){if(!signal?.aborted)note(controller.signal.aborted?'Stopped.':e.message)}
  finally{signal?.removeEventListener('abort',cancel);operation.current=null;working('')}
 }
 async function attach(file){
  if(!file||!fileTypes.includes(file.type)||!file.size||file.size>30*1024*1024)throw Error('Choose a supported file up to 30 MB.')
  if(local.reduce((n,o)=>n+o.file.size,0)+file.size>150*1024*1024)throw Error('Local source limit is 150 MB.')
  if(file.type.startsWith('audio/')!==sound)throw Error('Choose a file matching this layer type.')
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  const checksum=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  if(signal?.aborted)return
  const ref='file:'+checksum
  if(!originals.some(o=>sourceKey(o)===ref))files(old=>[...old,{local:true,file,checksum,mime_type:file.type,label:file.name}])
  history(old=>[...old.slice(-24),{doc,title,index,time}])
  version.current=crypto.randomUUID();setDoc({...doc,layers:doc.layers.map((l,i)=>i===index?{...l,ref}:l)});preview(null)
 }
 async function play(record,abort){
  if(record)readyForExport(doc,originals)
  let audio,resources
  try{
   if(doc.layers.some(l=>l.ref&&l.volume&&originals.some(o=>sourceKey(o)===l.ref&&!o.mime_type.startsWith('image/')))){
    audio=new AudioContext()
    await audio.resume()
    if(audio.state!=='running')throw Error('Allow browser audio before rendering.')
   }
   const partial=record?doc:{...doc,layers:doc.layers.map(l=>originals.some(o=>sourceKey(o)===l.ref)?l:{...l,ref:''})}
   resources=await loadStudio(partial,jobs,originals,access,abort)
   const result=await playStudio({doc:partial,canvas:canvas.current,resources,audio,record,signal:abort,
    at:!record&&time<doc.duration-.1?time:0,onTime:seek})
   if(result&&!abort.aborted){
    preview({url:URL.createObjectURL(result.blob),ext:result.ext})
    note('Rendered locally. Preview and download below.')
   }
   seek(0)
  }finally{if(resources)releaseMedia(resources);if(audio)await audio.close()}
 }
 async function save(){
  if(!title.trim())throw Error('Name the reel before saving.')
  const frames=inventory(doc,originals)
  const signature=JSON.stringify([title.trim(),frames])
  const prior=JSON.parse(sessionStorage.getItem(key+'/save')||'null')
  const requestId=prior?.signature===signature?prior.requestId:crypto.randomUUID()
  sessionStorage.setItem(key+'/save',JSON.stringify({signature,requestId}))
  await onSave({requestId,title:title.trim(),frames})
  note('Studio version saved. Local media stays on this device.')
 }
 function startDrag(e,i){
  if(busy)return
  e.currentTarget.setPointerCapture(e.pointerId)
  pick(i)
  drag.current={i,x:e.clientX,width:e.currentTarget.parentElement.getBoundingClientRect().width,l:doc.layers[i],first:true}
 }
 function move(e){
  const d=drag.current
  if(!d||!e.currentTarget.hasPointerCapture(e.pointerId)||index!==d.i)return
  patch(shiftLayer(d.l,round(d.l.from+(e.clientX-d.x)*doc.duration/d.width),doc.duration),d.first)
  d.first=false
 }
 const options=types.map(k=><button type="button" key={k} disabled={doc.layers.length>=24} onClick={()=>add(k)}>+ {labels[k]}</button>)
 return <section className="rs" aria-label="Layer studio">
  <div className="rs-head"><div><h3>Layer studio</h3><small>24 fps · {stamp(doc.duration)} · {doc.layers.length} layers</small></div>
   <button type="button" disabled={!!busy||!undo.length} onClick={undoLast}>Undo</button>
   <button type="button" disabled={!!busy||!onSave} onClick={()=>run('Saving',save)}>Save version</button>
   <button className="rs-primary" type="button" disabled={!!busy||!exportType||!!missing} onClick={()=>run('Exporting',s=>play(true,s))}>Export {exportType?.includes('mp4')?'MP4':'WebM'}</button>
  </div>
  {revision&&<div className="rs-callout tw-suggestion"><strong>Layer {revision.index+1}</strong>
   {Object.entries(revision.changes).map(([k,v])=><span key={k}>{k} · {String(v)}</span>)}
   <button type="button" disabled={!!busy} onClick={()=>{
    try{
     const next=applyEdit(doc,version.current,revision)
     change(next,revision.index);end(false);const l=next.layers[revision.index];seek((l.from+l.to)/2);consume()
    }catch(e){note(e.message)}
   }}>Apply layer edit</button> <button type="button" onClick={consume}>Dismiss</button></div>}
  {plan&&<div className="rs-callout tw-suggestion"><strong>{plan.title} · {plan.shots.length} scenes</strong> <button type="button" disabled={!!busy} onClick={()=>{open(fromPlan(plan),plan.title);consume()}}>Apply chat plan</button> <button type="button" onClick={consume}>Dismiss</button></div>}
  {notice&&<p role="status">{notice}</p>}
  {warning&&<p role="alert">{warning}</p>}
  {cacheError&&<p role="alert">Session recovery unavailable. Save this project version before leaving.</p>}
  {busy&&<div role="status">{busy}… {stamp(time)} {['Playing','Exporting'].includes(busy)&&<button type="button" onClick={()=>operation.current?.abort()}>Stop</button>}</div>}
  <fieldset disabled={!!busy}>
   <div className="rs-setup">
    <label>Project version<input value={title} maxLength={180} onChange={e=>name(e.target.value)}/></label>
    <Selector label="Canvas" value={doc.aspect} set={aspect=>change({...doc,aspect})} values={aspects}/>
    <Field label="Seconds" value={doc.duration} min={1} max={60} set={n=>change(resizeStudio(doc,n))}/>
    <label>Backdrop<input type="color" value={doc.background} onChange={e=>change({...doc,background:e.target.value})}/></label>
   </div>
   <div className="rs-actions">{options}</div>
   <div className="rs-stage">
    <div>
     <div className="rs-monitor"><canvas aria-label="Layered reel preview" ref={canvas} style={{aspectRatio:doc.aspect.replace(':','/')}}/></div>
     <div className="rs-player"><button type="button" onClick={()=>seek(0)}>Start</button>
      <button type="button" onClick={()=>run('Playing',s=>play(false,s))}>Play</button>
      <input aria-label="Playhead" type="range" min="0" max={doc.duration} step=".01" value={time} onChange={e=>seek(Number(e.target.value))}/>
      <output>{stamp(time)}</output></div>
     {missing>0&&<p className="rs-hint">{missing} unlinked {missing===1?'layer':'layers'}. Choose sources or remove unused layers to export. Play shows placeholders.</p>}
     <small>Use “Plan a reel” in assignment chat for a storyboard or “Refine layer” to edit your selection. Keep this tab visible during playback and export.</small>
    </div>
    <div className="rs-inspector">
     <div className="rs-head"><strong>{index+1} · {labels[selected.kind]}</strong>
      <button type="button" disabled={index===doc.layers.length-1} onClick={()=>reorder(1)}>Forward</button>
      <button type="button" disabled={!index} onClick={()=>reorder(-1)}>Back</button>
     </div>
     <label>{copy?'On-screen copy':sound?'Audio brief':'Shot direction'}
      <textarea rows="2" maxLength={300} value={selected.text} onChange={e=>patch({text:e.target.value})}/></label>
     {!copy&&<>
      <label>Source<select value={selected.ref} onChange={e=>patch({ref:e.target.value,trim:0})}><option value="">Choose source</option>
       {selected.ref&&!attached.some(o=>sourceKey(o)===selected.ref)&&<option value={selected.ref}>Relink original</option>}
       {attached.map((o,i)=><option key={i} value={sourceKey(o)}>{o.label||o.mime_type+' · '+(i+1)}</option>)}</select></label>
      <label>Use local {sound?'audio':'image or video'}<input type="file" accept={fileTypes.filter(t=>t.startsWith('audio/')===sound).join(',')} onChange={e=>{const f=e.target.files[0];e.target.value='';if(f)run('Reading',()=>attach(f))}}/></label>
      {!sound&&generate&&selected.text.trim()&&<button type="button" onClick={()=>generate(selected.text)}>Use direction in generator</button>}
     </>}
     <div className="rs-grid">
      <Field label="Start (s)" value={selected.from} min={0} max={selected.to-.05} set={from=>patch({from})}/>
      <Field label="End (s)" value={selected.to} min={selected.from+.05} max={doc.duration} set={to=>patch({to})}/>
      {!copy&&<Field label="Trim in (s)" value={selected.trim} min={0} max={300} set={trim=>patch({trim})}/>}
      <Selector label="Motion" value={selected.animation} values={sound?['none','fade']:animations} set={animation=>patch({animation})}/>
      {!sound&&!copy&&<><Selector label="Mask" value={selected.mask} values={masks} set={mask=>patch({mask})}/>
       <Selector label="Fit" value={selected.fit} values={['contain','cover']} set={fit=>patch({fit})}/></>}
      {copy&&<><label>Text colour<input type="color" value={selected.color} onChange={e=>patch({color:e.target.value})}/></label>
       <label>Box colour<input type="color" value={selected.fill==='none'?'#102329':selected.fill} onChange={e=>patch({fill:e.target.value})}/></label>
       <button type="button" onClick={()=>patch({fill:'none'})}>Clear box</button></>}
     </div>
     {!copy&&<Range label="Volume" value={selected.volume} set={volume=>patch({volume})}/>}
     {!sound&&<>
      <Range label="Opacity" value={selected.opacity} set={opacity=>patch({opacity})}/>
      <div className="rs-actions"><strong>Keyframe</strong>{[false,true].map(b=><button type="button" aria-pressed={endpoint===b} key={String(b)} onClick={()=>{end(b);seek(b?selected.to-.06:selected.from+.06)}}>{b?'End':'Start'}</button>)}
       <button type="button" onClick={()=>patch({x2:selected.x,y2:selected.y,size2:selected.size})}>Reset end</button></div>
      <div className="rs-grid">{['x','y','size'].map(k=><Range key={k} label={k==='size'?'Scale':k.toUpperCase()} min={k==='size'?1:0} max={k==='size'?(copy?30:220):100} value={selected[k+(endpoint?'2':'')]} set={n=>transform(k,n)}/>)}</div>
     </>}
     <div className="rs-actions"><button type="button" disabled={doc.layers.length>=24} onClick={()=>add(selected.kind,true)}>Duplicate</button>
      <button type="button" disabled={doc.layers.length===1} onClick={()=>reorder(0)}>Remove layer</button></div>
    </div>
   </div>
   <div className="rs-head"><strong>Timeline</strong><small>Drag to move · Top layer appears in front</small></div>
   <div className="rs-timeline">
    <div className="rs-row"><small>Seconds</small><div className="rs-ticks">{[0,.25,.5,.75,1].map(v=><small key={v}>{round(v*doc.duration)}</small>)}</div></div>
    {doc.layers.map((l,i)=><div key={i} className="rs-row">
     <button type="button" aria-pressed={index===i} onClick={()=>pick(i)}>{i+1} {labels[l.kind]}</button>
     <div className="rs-track"><button type="button" aria-pressed={index===i} data-kind={l.kind}
       title={(l.text||labels[l.kind])+' · '+stamp(l.from)+' – '+stamp(l.to)}
       onPointerDown={e=>startDrag(e,i)} onPointerMove={move} onLostPointerCapture={()=>{drag.current=null}}
       onClick={()=>pick(i)} style={{left:l.from/doc.duration*100+'%',width:(l.to-l.from)/doc.duration*100+'%'}}>{l.text||labels[l.kind]}</button>
      <i style={{left:time/doc.duration*100+'%'}}/></div>
    </div>).reverse()}
   </div>
   <small>Versions save timing, copy, directions and asset references. Local files stay on your device. Reattach them after reopening. Source limit 30 MB per file.</small>
   <div className="rs-actions">{saved.map(item=><button type="button" key={item.id} onClick={()=>{
    try{open(openStudio(item.frames,originals),item.title)}catch(e){note(e.message)}
   }}>Open · {item.title}</button>)}</div>
  </fieldset>
  {video&&<div className="rs-result"><video controls src={video.url} aria-label="Export preview"/><a download={'anka-reel.'+video.ext} href={video.url}>Download {video.ext.toUpperCase()}</a></div>}
 </section>
}

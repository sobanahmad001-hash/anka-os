import {verifiedFrameBytes} from './creativeAssembly.js'
import {REEL_SIZES,reelSupport} from './reelAssembly.js'
import {isCopy,isSound} from '../../supabase/functions/_shared/reelStudio.js'
import {pose,sourceKey,labels} from './studioTimeline.js'

function linesFor(ctx,text,width){
 const rows=[]
 let row=''
 for(const word of text.trim().split(/\s+/)){
  if(row&&ctx.measureText(row+' '+word).width>width){rows.push(row);row=''}
  row+=(row?' ':'')+word
  while(row.length>1&&ctx.measureText(row).width>width){
   let cut=row.length-1
   while(cut>1&&ctx.measureText(row.slice(0,cut)).width>width)cut--
   rows.push(row.slice(0,cut));row=row.slice(cut)
  }
 }
 if(row)rows.push(row)
 return rows
}
function box(ctx,w,h,r){
 ctx.beginPath()
 if(r==='circle')ctx.arc(0,0,Math.min(w,h)/2,0,Math.PI*2)
 else if(r==='rounded')ctx.roundRect(-w/2,-h/2,w,h,Math.min(w,h)*.09)
 else ctx.rect(-w/2,-h/2,w,h)
}
function type(ctx,l,size,width){
 const font=Math.max(9,width*size/100),step=font*1.21
 ctx.font='bold '+font+'px system-ui, sans-serif'
 ctx.textAlign='center';ctx.textBaseline='middle'
 const rows=linesFor(ctx,l.text,width*.82)
 if(!rows.length)return
 if(l.fill!=='none'){
  const w=Math.max(...rows.map(r=>ctx.measureText(r).width))+font*1.3
  box(ctx,w,rows.length*step+font*.67,'rounded')
  ctx.fillStyle=l.fill;ctx.fill()
 }else{ctx.shadowColor='#000a';ctx.shadowBlur=font*.16;ctx.shadowOffsetY=3}
 ctx.fillStyle=l.color
 rows.forEach((row,i)=>ctx.fillText(row,0,(i-(rows.length-1)/2)*step))
}
export function drawStudio(canvas,doc,t,resources){
 const [w,h]=REEL_SIZES[doc.aspect]
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
 const ctx=canvas.getContext('2d')
 ctx.fillStyle=doc.background;ctx.fillRect(0,0,w,h)
 doc.layers.forEach((l,i)=>{
  const p=pose(l,t)
  if(!p||isSound(l.kind))return
  const item=resources.get(i)
  ctx.save()
  try{
   ctx.translate(p.x*w/100,p.y*h/100);ctx.globalAlpha=p.alpha
   if(isCopy(l.kind)){type(ctx,l,p.size,w);return}
   const bw=w*p.size/100,bh=l.mask==='circle'||l.kind==='logo'?Math.min(w,h)*p.size/100:h*p.size/100
   box(ctx,bw,bh,l.mask);ctx.clip()
   if(!item||item.ref!==l.ref){
    ctx.fillStyle=l.kind==='logo'?'#ffffff25':'#ffffff0b';ctx.fill()
    type(ctx,{text:l.kind==='logo'?'Logo':l.text||labels[l.kind]+' '+(i+1),color:'#ffffff',fill:'none'},3.5,Math.min(bw,w))
    return
   }
   const {media,width,height}=item
   const scale=(l.fit==='cover'?Math.max:Math.min)(bw/width,bh/height)
   ctx.drawImage(media,-width*scale/2,-height*scale/2,width*scale,height*scale)
  }finally{ctx.restore()}
 })
}
export function releaseMedia(resources){
 for(const item of resources.values()){
  if(item.url){item.media.pause();item.media.removeAttribute('src');item.media.load();URL.revokeObjectURL(item.url)}
  else item.media.close()
 }
 resources.clear()
}
function waitFor(media,event,signal){
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted()
  const ok=()=>done(),fail=()=>done(Error('Media decoding failed. Try H.264 MP4, PNG, JPEG, MP3 or WAV.'))
  const timer=setTimeout(fail,15000)
  function done(error){
   clearTimeout(timer);signal.removeEventListener('abort',fail)
   media.removeEventListener(event,ok);media.removeEventListener('error',fail)
   if(error)reject(error);else resolve()
  }
  media.addEventListener(event,ok,{once:true});media.addEventListener('error',fail,{once:true})
  signal.addEventListener('abort',fail,{once:true})
 })
}
export async function loadStudio(doc,jobs,originals,access,signal){
 const result=new Map(),blobs=new Map()
 let total=0,pixels=0
 try{
  for(const [i,l] of doc.layers.entries()){
   signal.throwIfAborted()
   if(!l.ref)continue
   const saved=originals.find(o=>sourceKey(o)===l.ref)
   if(!saved)throw Error('Relink the original file for layer '+(i+1)+'.')
   if(isSound(l.kind)!==saved.mime_type.startsWith('audio/'))throw Error('Choose a compatible layer source.')
   if(!blobs.has(l.ref)){
    let blob=saved.file
    if(!blob){
     const job=jobs.find(j=>j.id===saved.job_id&&j.status==='ready')
     if(!job)throw Error('Reopen the source project.')
     const row=(await access.read(job)).outputs.find(o=>o.id===saved.id&&o.checksum===saved.checksum&&o.mime_type===saved.mime_type)
     if(!row)throw Error('Original no longer available.')
     blob=new Blob([await verifiedFrameBytes(row,fetch,signal)],{type:row.mime_type})
    }
    total+=blob.size
    if(total>150*1024*1024)throw Error('Reel sources exceed 150 MB.')
    blobs.set(l.ref,blob)
   }
   const blob=blobs.get(l.ref)
   if(blob.type.startsWith('image/')){
    const media=await createImageBitmap(blob)
    result.set(i,{media,ref:l.ref,width:media.width,height:media.height})
    pixels+=media.width*media.height
   }else{
    const media=document.createElement(isSound(l.kind)?'audio':'video'),url=URL.createObjectURL(blob)
    const item={media,url,ref:l.ref}
    result.set(i,item)
    media.playsInline=true;media.muted=true;media.preload='auto'
    const pending=waitFor(media,'loadeddata',signal)
    media.src=url;media.load();await pending
    if(!Number.isFinite(media.duration)||media.duration+.06<l.trim+l.to-l.from)
     throw Error('Layer '+(i+1)+' exceeds its '+media.duration.toFixed(1)+'s file. Shorten it or adjust the trim.')
    item.width=media.videoWidth;item.height=media.videoHeight
    pixels+=(item.width||0)*(item.height||0)
   }
   if(pixels>80000000)throw Error('Use smaller source images or fewer layers on this device.')
  }
  signal.throwIfAborted()
  return result
 }catch(error){releaseMedia(result);throw error}
}
export async function seekStudio(resources,doc,time,signal){
 await Promise.all([...resources].map(async ([i,item])=>{
  if(!item.url)return
  const l=doc.layers[i],p=pose(l,time)
  item.media.pause()
  const target=p?.time??l.trim
  if(Math.abs(item.media.currentTime-target)>.005){
   item.media.currentTime=target
   if(item.media.seeking)await waitFor(item.media,'seeked',signal)
  }
 }))
}
export async function playStudio({canvas,doc,resources,signal,record,at=0,onTime,audio}){
 let stream,recorder,recorderError,bytes=0,stopped
 const chunks=[],nodes=[]
 const check=()=>{
  signal.throwIfAborted()
  if(document.hidden)throw Error('Keep the Studio tab visible during playback.')
  if(recorderError)throw recorderError
 }
 try{
  await seekStudio(resources,doc,at,signal)
  check()
  const out=audio&&(record?audio.createMediaStreamDestination():audio.destination)
  for(const [i,item] of resources){
   if(!item.url||!doc.layers[i].volume||!audio)continue
   const node=audio.createMediaElementSource(item.media),gain=audio.createGain()
   node.connect(gain);gain.connect(out);nodes.push({node,gain});item.gain=gain
   item.media.muted=false
  }
  drawStudio(canvas,doc,at,resources)
  if(record){
   const mime=reelSupport(globalThis,{preferMp4:true})
   if(!mime)throw Error('Use a browser with canvas recording support.')
   stream=canvas.captureStream(24)
   out?.stream.getAudioTracks().forEach(track=>stream.addTrack(track))
   recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:4500000})
   recorder.ondataavailable=e=>{
    bytes+=e.data.size
    if(bytes>60*1024*1024)recorderError=Error('Video exceeds the 60 MB export limit.')
    else if(e.data.size)chunks.push(e.data)
   }
   recorder.onerror=()=>{recorderError=Error('Browser recording failed.')}
   stopped=new Promise(resolve=>{recorder.onstop=resolve})
   recorder.start(250)
  }
  const start=performance.now()
  while(true){
   check()
   const t=at+(performance.now()-start)/1000
   if(t>=doc.duration)break
   for(const [i,item] of resources){
    if(!item.url)continue
    const p=pose(doc.layers[i],t)
    if(!p){if(!item.media.paused)item.media.pause();continue}
    if(item.gain)item.gain.gain.value=p.volume
    if(!item.started){
     item.started=true
     item.media.play().catch(()=>{recorderError=Error('Playback blocked. Allow media playback or try a smaller file.')})
    }else if(item.media.error)throw Error('Browser could not play a layer.')
   }
   drawStudio(canvas,doc,t,resources)
   onTime(t)
   await new Promise(resolve=>setTimeout(resolve,1000/30))
  }
  if(record){
   recorder.stop();await stopped;check()
   const blob=new Blob(chunks,{type:recorder.mimeType})
   if(!blob.size)throw Error('Empty recording. Try another browser.')
   return {blob,ext:recorder.mimeType.startsWith('video/mp4')?'mp4':'webm'}
  }
 }finally{
  if(recorder?.state==='recording')recorder.stop()
  stream?.getTracks().forEach(track=>track.stop())
  for(const item of resources.values())if(item.url)item.media.pause()
  nodes.forEach(({node,gain})=>{node.disconnect();gain.disconnect()})
 }
}

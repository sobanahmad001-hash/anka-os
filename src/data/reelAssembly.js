import {verifiedFrameBytes} from './creativeAssembly.js'
import {appendWorkshopNavigation} from './workshopNavigation.js'

export function projectVideoGenerationPath(project,engagement){
 if(!project?.id||!project.organization_id||engagement?.project_id!==project.id||engagement.organization_id!==project.organization_id)return null
 return appendWorkshopNavigation('/sphere/design',{organizationId:project.organization_id,projectId:project.id,engagementId:engagement.id,workshopTab:'chat',origin:`/sphere/workspace/projects/${encodeURIComponent(project.id)}?tab=project-chat&channel=branding&pipelineService=branding&designBranch=marketing`})
}

export const REEL_MIMES=['image/png','image/jpeg','video/mp4','video/quicktime']
export const REEL_SIZES={'9:16':[720,1280],'1:1':[720,720],'16:9':[1280,720]}
export function reelSupport(scope=globalThis,{preferMp4=false}={}){
 if(!scope.MediaRecorder||!scope.HTMLCanvasElement?.prototype.captureStream)return null
 const webm=['video/webm;codecs=vp9','video/webm;codecs=vp8']
 // Generic MP4 can select VP9/Opus. Prefer H.264/AAC for social exports.
 const choices=preferMp4?['video/mp4;codecs=avc1,mp4a.40.2','video/mp4',...webm]:[...webm,'video/mp4']
 return choices.find(type=>scope.MediaRecorder.isTypeSupported(type))||null
}
export function validateReel(frames){
 if(!Array.isArray(frames)||frames.length<1||frames.length>10)throw Error('Choose 1–10 retained clips')
 const ids=new Set();let duration=0
 for(const frame of frames){
  if(frame.audio!==undefined&&(!['preserve','silent'].includes(frame.audio)||frame.audio!==frames[0].audio))throw Error('Use one valid audio setting for the reel')
  if(!frame?.output_id||!frame.job_id||ids.has(frame.output_id)||!/^[a-f0-9]{64}$/.test(frame.checksum||'')||!REEL_SIZES[frame.aspect]||frame.aspect!==frames[0].aspect||!['cover','contain'].includes(frame.fit)||!Number.isInteger(frame.duration_ms)||frame.duration_ms<1000||frame.duration_ms>10000||!Number.isInteger(frame.start_ms)||frame.start_ms<0||frame.start_ms>300000||typeof frame.caption!=='string'||frame.caption.length>120)throw Error('Invalid reel clip settings or original identity')
  ids.add(frame.output_id);duration+=frame.duration_ms
 }
 if(duration>60000)throw Error('Keep the reel within 60 seconds')
 return frames
}
export function reelRect(sw,sh,width,height,fit){
 const scale=(fit==='cover'?Math.max:Math.min)(width/sw,height/sh)
 return [(width-sw*scale)/2,(height-sh*scale)/2,sw*scale,sh*scale]
}
export function reelManifest(title,frames){return {schema:'anka_creative_reel',version:2,title,frames:validateReel(frames),audio:frames[0].audio||'silent',fps:24}}

// Only exact, freshly authorized retained originals enter the renderer. No provider calls.
export async function retainReel(frames,jobs,access,signal){
 validateReel(frames);const retained=[];let total=0
 for(const frame of frames){
  signal?.throwIfAborted()
  const job=jobs.find(item=>item.id===frame.job_id&&item.status==='ready')
  if(!job)throw Error('Reload the retained original before exporting')
  const result=await access.read(job);signal?.throwIfAborted()
  const original=result.outputs.find(item=>item.id===frame.output_id&&item.checksum===frame.checksum&&REEL_MIMES.includes(item.mime_type))
  if(!original)throw Error('Original changed or is no longer accessible')
  const bytes=await verifiedFrameBytes(original,fetch,signal)
  total+=bytes.length;if(total>150*1024*1024)throw Error('Reel sources exceed the 150 MB export limit')
  retained.push({...frame,mime_type:original.mime_type,bytes})
 }
 return retained
}

export async function renderReel(frames,{signal,preferMp4=false,onProgress=()=>{},audio=frames[0]?.audio||'silent'}={}){
 validateReel(frames)
 if(!['preserve','silent'].includes(audio))throw Error('Choose original audio or silent export')
 const mime=reelSupport(globalThis,{preferMp4});if(!mime)throw Error('This browser cannot export reels. Use a current Chrome or Edge browser with video recording support.')
 const [width,height]=REEL_SIZES[frames[0].aspect],canvas=document.createElement('canvas')
 canvas.width=width;canvas.height=height
 const ctx=canvas.getContext('2d'),resources=[],chunks=[]
 let stream,recorder,audioContext,audioDestination,failed=null
 const check=()=>{signal?.throwIfAborted();if(document.hidden)throw Error('Keep this tab visible during export. Return here and retry.');if(failed)throw failed}
 const load=element=>new Promise((resolve,reject)=>{
  const done=()=>{cleanup();resolve()},bad=()=>{cleanup();reject(Error('This browser cannot decode this retained clip'))},abort=()=>{cleanup();reject(Error('Export cancelled'))}
  const timeout=setTimeout(bad,15000)
  function cleanup(){clearTimeout(timeout);element.removeEventListener('loadeddata',done);element.removeEventListener('error',bad);signal?.removeEventListener('abort',abort)}
  element.addEventListener('loadeddata',done,{once:true});element.addEventListener('error',bad,{once:true});signal?.addEventListener('abort',abort,{once:true});element.load()
 })
 try{
  if(audio==='preserve'&&frames.some(frame=>frame.mime_type?.startsWith('video/'))){
   const AudioEngine=globalThis.AudioContext||globalThis.webkitAudioContext
   if(!AudioEngine)throw Error('This browser cannot preserve audio. Choose silent export explicitly or use Chrome or Edge.')
   audioContext=new AudioEngine();audioDestination=audioContext.createMediaStreamDestination()
   await audioContext.resume()
   if(audioContext.state!=='running')throw Error('Allow audio playback in this browser, then export again.')
  }
  for(const frame of frames){
   check();if(!(frame.bytes instanceof Uint8Array))throw Error('Verified original bytes required')
   const blob=new Blob([frame.bytes],{type:frame.mime_type})
   if(frame.mime_type.startsWith('image/')){const bitmap=await createImageBitmap(blob);resources.push({frame,media:bitmap,width:bitmap.width,height:bitmap.height})}
   else{
    const url=URL.createObjectURL(blob),video=document.createElement('video');resources.push({frame,media:video,url})
    video.muted=true;video.playsInline=true;video.preload='auto';video.src=url;await load(video)
    if(audioDestination){
     const source=audioContext.createMediaElementSource(video)
     source.connect(audioDestination);video.muted=false
     resources.at(-1).audioSource=source
    }
    if(!Number.isFinite(video.duration)||video.duration*1000+50<frame.start_ms+frame.duration_ms)throw Error('Clip trim extends beyond the source video')
    Object.assign(resources.at(-1),{width:video.videoWidth,height:video.videoHeight})
   }
  }
  check();stream=canvas.captureStream(24)
  audioDestination?.stream.getAudioTracks().forEach(track=>stream.addTrack(track))
  recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:4000000})
  let bytes=0
  recorder.ondataavailable=event=>{if(event.data.size){bytes+=event.data.size;if(bytes>60*1024*1024)failed=Error('Encoded reel exceeds 60 MB');else chunks.push(event.data)}}
  recorder.onerror=()=>{failed=Error('Browser video encoding failed')}
  const stopped=new Promise(resolve=>{recorder.onstop=resolve})
  recorder.start(250)
  for(const [index,item] of resources.entries()){
   check();const {frame,media}=item
   if(item.url){media.currentTime=frame.start_ms/1000;if(media.seeking)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Video seek timed out')),10000);media.addEventListener('seeked',()=>{clearTimeout(timer);resolve()},{once:true})});await media.play()}
   const started=performance.now()
   while(performance.now()-started<frame.duration_ms){
    check();ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);ctx.drawImage(media,...reelRect(item.width,item.height,width,height,frame.fit))
    if(frame.caption){
     const font=Math.round(width/22);ctx.font=`600 ${font}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle'
     const lines=[];let line=''
     for(const char of frame.caption){if(ctx.measureText(line+char).width>width*.82){lines.push(line);line=char}else line+=char}if(line)lines.push(line)
     const lineHeight=font*1.3,box=lines.length*lineHeight+font,y=height*.85-box/2
     ctx.fillStyle='rgba(0,0,0,.75)';ctx.fillRect(width*.06,y-box/2,width*.88,box);ctx.fillStyle='#fff'
     lines.forEach((text,i)=>ctx.fillText(text,width/2,y+(i-(lines.length-1)/2)*lineHeight))
    }
    onProgress(index+1,frames.length)
    await new Promise(resolve=>setTimeout(resolve,1000/24))
   }
   if(item.url)media.pause()
  }
  check();recorder.stop();await stopped;check()
  const blob=new Blob(chunks,{type:recorder.mimeType});if(!blob.size)throw Error('Browser returned an empty video')
  return {blob,width,height,extension:recorder.mimeType.startsWith('video/mp4')?'mp4':'webm'}
 }finally{
  if(recorder?.state==='recording')recorder.stop()
  stream?.getTracks().forEach(track=>track.stop())
  resources.forEach(item=>item.audioSource?.disconnect())
  if(audioContext)await audioContext.close()
  for(const item of resources){if(item.url){item.media.pause();item.media.removeAttribute('src');item.media.load();URL.revokeObjectURL(item.url)}else item.media.close()}
 }
}

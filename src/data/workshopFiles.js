const bucket='sphere-workshop-files'
const types={
 png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',pdf:'application/pdf',
 txt:'text/plain',md:'text/markdown',csv:'text/csv',mp4:'video/mp4',webm:'video/webm',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const acceptedFiles=Object.keys(types).map(ext=>'.'+ext).join(',')

export function addFiles(current,selection){
 if(current.length+selection.length>3)throw Error('Attach up to three files per message.')
 return [...current,...Array.from(selection,file=>{
  const ext=/\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase()
  if(!Object.hasOwn(types,ext))throw Error('Choose a PDF, Office document, JPG, PNG, WebP, TXT, MD, CSV, MP4 or WebM.')
  if(file.name.length>160||/[\\/\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(file.name))throw Error('Rename this file using a shorter, plain filename.')
  if(!file.size||file.size>10*1024*1024)throw Error('Choose non-empty files up to 10 MB each.')
  return {file,id:crypto.randomUUID(),contentType:types[ext]}
 })]
}

// Retry a partial upload without replacing an object or sending file bytes to AI.
export async function uploadFiles(client,files,project,actor,action,uploaded,active){
 const manifest=[]
 for(const {file,id,contentType} of files){
  if(!active())throw Error('Chat closed.')
  const path=[project,actor,action,id].join('/')
  if(!uploaded.has(path)){
   const {error}=await client.storage.from(bucket).upload(path,file.slice(0,file.size,contentType),{contentType,upsert:false})
   if(error)throw Error('Could not upload '+file.name+'. Check your connection and retry or remove the file.')
   uploaded.add(path)
  }
  manifest.push({name:file.name,path,bytes:file.size})
 }
 return manifest
}

export async function downloadFile(client,{path,name}){
 const {data,error}=await client.storage.from(bucket).download(path)
 if(error||!data)throw Error('Unable to download the attachment. Check your project access.')
 // Always download as a file rather than rendering arbitrary content in the app.
 const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}))
 const link=document.createElement('a')
 link.href=url;link.download=name;link.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}

// Decode locally so the provider receives only the labelled, silent frames.
// Keep media bytes out of draft storage and the database request signature.
function waitForMedia(video,event,start){
 return new Promise((resolve,reject)=>{
  const done=ok=>{
   clearTimeout(timer)
   video.removeEventListener(event,ready)
   video.removeEventListener('error',failed)
   if(ok)resolve()
   else reject(Error('This browser could not decode the clip. Try an MP4 or WebM that plays on this device.'))
  }
  const ready=()=>done(true),failed=()=>done(false)
  const timer=setTimeout(failed,10000)
  video.addEventListener(event,ready)
  video.addEventListener('error',failed)
  try{start()}catch{failed()}
 })
}

async function sampleVideo(file,active){
 const video=document.createElement('video'),canvas=document.createElement('canvas')
 const url=URL.createObjectURL(file)
 try{
  video.muted=true;video.playsInline=true;video.preload='auto'
  await waitForMedia(video,'loadedmetadata',()=>{video.src=url})
  const {duration,videoWidth,videoHeight}=video
  if(!Number.isFinite(duration)||duration<=0||!videoWidth||!videoHeight)throw Error('Choose a video with a finite duration and visible frames.')
  const scale=Math.min(1,640/Math.max(videoWidth,videoHeight))
  canvas.width=Math.max(1,Math.round(videoWidth*scale));canvas.height=Math.max(1,Math.round(videoHeight*scale))
  const ctx=canvas.getContext('2d')
  const frames=[],count=Math.min(6,Math.max(1,Math.ceil(duration*2)))
  for(let i=0;i<count;i++){
   if(!active())throw Error('Chat closed.')
   const time=duration*(i+.5)/count
   await waitForMedia(video,'seeked',()=>{video.currentTime=time})
   ctx.drawImage(video,0,0,canvas.width,canvas.height)
   const image=canvas.toDataURL('image/jpeg',.78)
   if(!image.startsWith('data:image/jpeg;base64,')||image.length>300000)throw Error('Could not prepare this video. Try a smaller clip.')
   frames.push({time:Number(time.toFixed(3)),image})
  }
  return frames
 }finally{
  video.removeAttribute('src');video.load();URL.revokeObjectURL(url)
 }
}

export async function prepareAnalysis(files,active){
 if(files.reduce((sum,item)=>sum+item.file.size,0)>10485760)throw Error('Analyze up to 10 MB total per message. Split the files or turn off analysis.')
 const videos=[]
 for(const [index,{file,contentType}] of files.entries()){
  if(contentType.startsWith('video/'))videos.push({index,frames:await sampleVideo(file,active)})
 }
 const encoded=JSON.stringify(videos)
 if(encoded.length>3000000)throw Error('Send these clips separately to analyze them.')
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(encoded))
 return {videos,digest:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')}
}

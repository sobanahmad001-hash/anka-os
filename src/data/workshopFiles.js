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

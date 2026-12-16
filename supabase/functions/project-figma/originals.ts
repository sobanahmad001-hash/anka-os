import {FigmaReadError} from './provider.ts'

const bucket='figma-original-exports'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export function originalId(sha:string){
 if(!/^[0-9a-f]{64}$/.test(sha))throw new FigmaReadError(400,'Invalid image digest.')
 // UUIDv8 reserved for content-addressed exports on the existing media transport.
 return [sha.slice(0,8),sha.slice(8,12),'8'+sha.slice(13,16),'a'+sha.slice(17,20),sha.slice(20,32)].join('-')
}
export function isOriginal(id:unknown){
 return typeof id==='string' && uuid.test(id) && id[14]==='8' && id[19]==='a'
}
function location(org:string,project:string,page:string,id:string){
 if(![org,project,page].every(s=>typeof s==='string'&&uuid.test(s))||!isOriginal(id))
  throw new FigmaReadError(400,'Invalid export scope.')
 return [org,project,page,id+'.png'].join('/')
}

export function originalWriter(admin:any,org:string,project:string,sources:any[]){
 const pages=new Map(sources.map(s=>[s.build,s.page_id]))
 let total=0
 return async(build:any,proof:{checksum:string},bytes:Uint8Array)=>{
  total+=bytes.length
  if(total>32*1024*1024)throw new FigmaReadError(413,'Review fewer pages. The originals exceed 32 MiB per batch.')
  const page=pages.get(build),id=originalId(proof.checksum)
  const path=location(org,project,page,id)
  const {error}=await admin.storage.from(bucket).upload(path,bytes,{contentType:'image/png',upsert:false})
  if(error && String(error.statusCode)!=='409' && error.error!=='Duplicate')
   throw new FigmaReadError(503,'The full-size Figma export could not be retained. Retry the build.')
  return {version_id:id,checksum:proof.checksum,page_id:page,name:'Figma original · 1×',source:'figma-export'}
 }
}

export async function readOriginal(db:any,admin:any,body:any,headers:Record<string,string>){
 const path=location(body.org,body.project,body.page_id,body.version_id)
 const inventory=await db.rpc('website_manual_inventory',{p_org:body.org,p_project:body.project})
 if(inventory.error||!inventory.data?.some((p:any)=>p.id===body.page_id))
  throw new FigmaReadError(403,'Website inventory access required.')
 const {data,error}=await admin.storage.from(bucket).download(path)
 if(error||!data||data.size>10485760)throw new FigmaReadError(404,'Rebuild this page to recover its missing original.')
 const bytes=await data.arrayBuffer()
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
 if(originalId(sha)!==body.version_id)throw new FigmaReadError(409,'The Figma export has changed.')
 return new Response(bytes,{headers:{...headers,'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
}

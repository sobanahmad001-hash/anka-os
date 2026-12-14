import {FigmaReadError} from './provider.ts'

/** Export only image layers from the exact reviewed version, never whole page frames. */
export async function retainBuildAssets(builds:any[],token:string,fetcher=fetch){
 if(builds.reduce((n,b)=>n+b.assets.length,0)>12)throw new FigmaReadError(400,'A batch supports at most 12 image layers. Split this batch.')
 const requests=builds.flatMap(b=>b.assets.filter((a:any)=>!a.workshop).map((a:any)=>({build:b,asset:a})))
 if(!requests.length)return
 const source=builds[0].source
 const url=new URL('https://api.figma.com/v1/images/'+source.file_key)
 url.searchParams.set('ids',[...new Set(requests.map(r=>r.asset.node_id))].join(','));url.searchParams.set('version',source.file_version)
 url.searchParams.set('format','png');url.searchParams.set('scale','1')
 const response=await fetcher(url,{headers:{'X-Figma-Token':token},redirect:'error'})
 if(!response.ok)throw new FigmaReadError(response.status===429?429:502,'Figma image export unavailable. No draft was saved.')
 const result=await response.json();let total=0
 const cache=new Map<string,any>()
 for(const {build,asset} of requests){
  if(!cache.has(asset.node_id)){
   const href=result.images?.[asset.node_id]
   if(typeof href!=='string')continue
   const target=new URL(href)
   if(target.protocol!=='https:'||target.username||target.password||target.port||!(/(^|\.)s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(target.hostname)||target.hostname==='s3.amazonaws.com'||target.hostname.endsWith('.figma.com')))throw new FigmaReadError(502,'Unsupported Figma asset host.')
   const original=await fetcher(target,{redirect:'error'})
   if(!original.ok||!original.body)continue
   const reader=original.body.getReader(),chunks:Uint8Array[]=[];let size=0
   try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>350000||total+size>1100000)throw new FigmaReadError(400,'Image snapshot limit exceeded. Use smaller image layers or split the batch.');chunks.push(part.value)}}finally{await reader.cancel()}
   const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
   if(size<24||[137,80,78,71,13,10,26,10].some((v,i)=>bytes[i]!==v))throw new FigmaReadError(502,'Figma did not return a PNG original.')
   const view=new DataView(bytes.buffer),width=view.getUint32(16),height=view.getUint32(20)
   if(!width||!height||width*height>32000000)throw new FigmaReadError(400,'Image dimensions exceed the supported limit.')
   total+=size
   let binary='';for(let i=0;i<size;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
   const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
   cache.set(asset.node_id,{checksum,byte_length:size,mime_type:'image/png',bytes_base64:btoa(binary),width,height})
  }
  const saved=cache.get(asset.node_id)
  if(saved){Object.assign(asset,saved);build.issues=build.issues.filter((i:any)=>!(i.code==='asset-pending'&&i.node_id===asset.node_id&&i.breakpoint===asset.breakpoint))}
 }
 for(const build of builds)build.executable=!build.issues.some((i:any)=>i.severity==='blocked')
}

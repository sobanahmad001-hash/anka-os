import {FigmaReadError} from './provider.ts'

const maxPlacements = 24
const maxPngBytes = 350_000
const maxRetainedBytes = 1_100_000
const retrySmaller = Symbol('retry at a smaller export scale')

/** Match the database byte budget, including jsonb's spaces between elements and values. */
export function ensureRetainableBatch(sources:unknown) {
  const json=JSON.stringify(sources)
  let bytes=new TextEncoder().encode(json).byteLength, quoted=false
  for (let i=0;i<json.length;i++) {
    const c=json[i]
    if (quoted && c==='\\') { i++; continue }
    if (c==='"') quoted=!quoted
    else if (!quoted && (c===','||c===':')) bytes++
  }
  if (bytes>2_000_000) throw new FigmaReadError(413,'This selection exceeds the saved build size limit. Review fewer pages or use smaller source frames.')
}

async function readPng(href:string, budget:number, fetcher:typeof fetch, embed=true) {
  const target = new URL(href)
  const allowedHost = /(^|\.)s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(target.hostname) ||
    target.hostname === 's3.amazonaws.com' || target.hostname.endsWith('.figma.com')
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !allowedHost) {
    throw new FigmaReadError(502, 'Unsupported Figma asset host.')
  }
  const response = await fetcher(target,{redirect:'error',signal:AbortSignal.timeout(12000)})
  if (!response.ok || !response.body) { await response.body?.cancel(); return null }
  if (Number(response.headers.get('content-length')) > budget) { await response.body.cancel(); return retrySmaller }
  const reader = response.body.getReader(), chunks:Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > budget) return retrySmaller
      chunks.push(part.value)
    }
  } finally { await reader.cancel() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength }
  if (size < 24 || [137,80,78,71,13,10,26,10].some((value,i)=>bytes[i]!==value)) {
    throw new FigmaReadError(502,'Figma did not return a PNG original.')
  }
  const view = new DataView(bytes.buffer), width = view.getUint32(16), height = view.getUint32(20)
  if (!width || !height || width*height > 32_000_000) throw new FigmaReadError(400,'Image dimensions exceed the supported limit.')
  const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  const proof={checksum,byte_length:size,mime_type:'image/png',width,height}
  if(!embed)return proof
  let binary = ''
  for (let i=0; i<size; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192))
  return {...proof,bytes_base64:btoa(binary)}
}

/** Retain individual, version-pinned image layers. The aggregate counts every embedded placement. */
export async function retainBuildAssets(builds:any[], token:string, fetcher=fetch, writeOriginal?:(build:any,proof:{checksum:string},bytes:Uint8Array)=>Promise<any>) {
  const assets=builds.flatMap(build=>build.assets)
  const decorative=assets.filter(asset=>asset.render_role==='artwork'||asset.render_role==='paint'&&!asset.image_ref)
  if(assets.length-decorative.length>maxPlacements || decorative.length>24){
    throw new FigmaReadError(400,'A batch supports 24 image placements and 24 decorative layers. Review fewer pages together.')
  }
  const slots = new Map<string, Array<{build:any,asset:any}>>()
  const source = builds[0]?.source
  for (const build of builds) {
    if (build.source.file_key !== source.file_key || build.source.file_version !== source.file_version) {
      throw new FigmaReadError(400,'Choose frames from a single version of the connected file.')
    }
    for (const asset of build.assets.filter((a:any)=>!a.workshop)) {
      const refs = slots.get(asset.node_id) || []
      refs.push({build,asset}); slots.set(asset.node_id,refs)
    }
  }
  async function exportUrls(ids:string[],scale:number) {
    const url = new URL('https://api.figma.com/v1/images/'+source.file_key)
    url.search = new URLSearchParams({ids:ids.join(','),version:source.file_version,format:'png',scale:String(scale)}).toString()
    const response=await fetcher(url,{headers:{'X-Figma-Token':token},redirect:'error',signal:AbortSignal.timeout(18000)})
    if(!response.ok)throw new FigmaReadError(response.status===429?429:502,'Figma image export unavailable. No draft was saved.')
    return (await response.json()).images
  }
  // A plate contains the photo plus its Figma crop and paint stack. A different
  // file would silently change that artwork even if its size and name matched.
  const plates=assets.filter(asset=>asset.render_role==='paint'&&asset.workshop)
  if(plates.length){
    const ids=[...new Set<string>(plates.map(asset=>asset.node_id))]
    const urls=await exportUrls(ids,1)
    for(const id of ids){
      const proof=typeof urls?.[id]==='string'?await readPng(urls[id],10*1024*1024,fetcher,false):null
      for(const plate of plates.filter(asset=>asset.node_id===id)){
        if(!proof||proof===retrySmaller||proof.checksum!==plate.workshop.checksum)
          throw new FigmaReadError(409,'This background needs the exact approved PNG exported from its Figma layer at 1×, including its crop and overlays.')
        Object.assign(plate,proof)
      }
    }
  }
  let pending = [...slots.keys()], remainingBytes = maxRetainedBytes
  for (const scale of (writeOriginal?[1]:[1,0.5,0.25,0.125])) {
    if (!pending.length) break
    const images=await exportUrls(pending,scale)
    const occurrences = pending.reduce((n,id)=>n+slots.get(id)!.length,0)
    const share = Math.min(maxPngBytes,Math.floor(remainingBytes/occurrences))
    const retry:string[] = []
    for (let i=0; i<pending.length; i+=4) {
      const group = pending.slice(i,i+4)
      const results = await Promise.all(group.map(id=>typeof images?.[id]==='string'?readPng(images[id],writeOriginal?10485760:share,fetcher):null))
      for (const [j,snapshot] of results.entries()) {
        const id = group[j]
        if (snapshot===retrySmaller) { retry.push(id); continue }
        if (!snapshot) continue
        for (const {build,asset} of slots.get(id)!) {
          if(writeOriginal && snapshot.byte_length>share && 'bytes_base64' in snapshot){
            const {bytes_base64,...proof}=snapshot
            const bytes=Uint8Array.from(atob(bytes_base64),c=>c.charCodeAt(0))
            Object.assign(asset,proof,{workshop:await writeOriginal(build,proof,bytes)})
          }else{
            Object.assign(asset,snapshot)
            remainingBytes -= snapshot.byte_length
          }
          build.issues = build.issues.filter((issue:any)=>!(issue.code==='asset-pending' && issue.node_id===id && issue.breakpoint===asset.breakpoint))
          if (scale<1) {
            asset.export_scale=scale
            build.issues.push({severity:'warning',code:'image-export-scale',node_id:id,node_name:asset.id,breakpoint:asset.breakpoint,
              message:'Retained a '+snapshot.width+' × '+snapshot.height+' PNG at '+(100*scale)+'% export scale. Review image sharpness.'})
          }
        }
      }
    }
    pending=retry
  }
  for (const id of pending) for (const {build,asset} of slots.get(id)!) {
    const issue=build.issues.find((i:any)=>i.code==='asset-pending'&&i.node_id===id&&i.breakpoint===asset.breakpoint)
    if (issue) issue.message=writeOriginal?'A full-size image exceeds 10 MiB. Optimize the original, then rebuild.':'This image exceeds the retained size budget at every supported export scale. Select a smaller Workshop image to execute this version.'
  }
  for (const build of builds) build.executable=!build.issues.some((issue:any)=>issue.severity==='blocked')
}

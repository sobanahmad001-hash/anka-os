import {FigmaReadError} from './provider.ts'
import {inspectVideoReference} from '../_shared/designVideoReferenceInspection.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const checksum = /^[0-9a-f]{64}$/
const bucket = 'design-generated-media'
const maxBytes = 10 * 1024 * 1024

// Read under the signed-in member's RLS before using any storage privileges.
export async function approvedPhotos(db:any, org:string, project:string, ids?:string[], offset=0) {
  let query = db.from('design_asset_versions').select(
    'id,asset_id,version_number,mime_type,byte_size,storage_bucket,storage_path,' +
    'asset:design_assets!inner(name,archived_at,engagement:engagements!inner(project_id)),' +
    'review:design_asset_review_events!inner(id,event_type,object_checksum)'
  ).eq('organization_id',org).eq('asset.engagement.project_id',project)
    .is('asset.archived_at',null).eq('review.event_type','approved')
    .eq('mime_type','image/png').eq('storage_bucket',bucket)
  if (ids) {
    if (!ids.length || ids.length > 12 || ids.some(id=>!uuid.test(id))) throw new FigmaReadError(400,'Choose saved Workshop images.')
    query = query.in('id',ids)
  } else {
    query = query.order('created_at',{ascending:false}).order('id').range(offset,offset+49)
  }
  const {data,error} = await query
  if (error) throw new FigmaReadError(503,'Workshop images could not be read. Try again.')
  return (data||[]).filter((r:any)=>r.asset?.engagement?.project_id===project &&
    r.storage_path?.startsWith(org+'/') && checksum.test(r.review?.[0]?.object_checksum))
}

export function publicPhoto(row:any) {
  return {version_id:row.id,asset_id:row.asset_id,name:row.asset.name,version_number:row.version_number,
    review_id:row.review[0].id,checksum:row.review[0].object_checksum,mime_type:row.mime_type}
}

// A paint slot comes exclusively from the server compiler’s verified rectangle.
export function isPhotoPlate(layer:any) {
  return layer.render_role==='paint' && Boolean(layer.source_node_id && layer.image_ref)
}

export function canMapWorkshopPhoto(layer:any) {
  return !layer.render_role || isPhotoPlate(layer)
}

// Only IDs are accepted from clients. Names, checksums, approvals and file paths come from the registry.
export function applyWorkshopMedia(sources:any[], mappings:any[], photos:any[], clips:any[] = []) {
  const byVersion = new Map(photos.map(p=>[p.id,p]))
  for (const {build,page_id} of sources) {
    const requested = mappings.find(m=>m.page_id===page_id)?.workshop_media || {}
    if (typeof requested !== 'object' || Array.isArray(requested) || Object.keys(requested).length>12)
      throw new FigmaReadError(400,'Choose up to twelve image placements.')
    for (const [slot,entry] of Object.entries(requested)) {
      const item=entry as {version_id:string,alt:string,video_version_id?:string}
      if(!item || typeof item.alt!=='string' || item.alt.length>300 || !uuid.test(item.version_id))
        throw new FigmaReadError(400,'Review the image and its alt text.')
      const layer=build.assets.find((a:any)=>a.id===slot&&canMapWorkshopPhoto(a))
      const photo=byVersion.get(item.version_id)
      if (!layer || !photo) throw new FigmaReadError(409,'An image placement or approved Workshop version changed. Review it again.')
      if(isPhotoPlate(layer)&&(item.video_version_id||item.alt.trim()!==''))throw new FigmaReadError(400,'A decorative photo background requires its exact full-size PNG, with empty alt text and no video.')
      layer.workshop=publicPhoto(photo)
      layer.alt=item.alt.trim()
      const setAlt=(node:any)=>{if(node.asset_id===slot)node.alt=layer.alt;for (const child of node.children||[])setAlt(child)}
      setAlt(build.frames[layer.breakpoint])
      layer.mime_type=photo.mime_type
      layer.checksum=photo.review[0].object_checksum
      if(item.video_version_id){
        const clip=clips.find(c=>c.page_id===page_id&&c.version_id===item.video_version_id)
        if(!clip||clip.mime_type!=='video/mp4'||!checksum.test(clip.checksum))throw new FigmaReadError(409,'Choose a clip shared for this page and an approved poster.')
        const posterId=layer.id+':poster'
        build.assets.push({...layer,id:posterId,media_role:'poster'})
        layer.workshop={version_id:clip.version_id,page_id,name:clip.name,checksum:clip.checksum,mime_type:'video/mp4',byte_length:clip.byte_length}
        Object.assign(layer,{media_role:'clip',mime_type:'video/mp4',checksum:clip.checksum,byte_length:clip.byte_length})
        const setVideo=(node:any)=>{if(node.asset_id===slot){node.kind='video';node.poster_id=posterId}for(const child of node.children||[])setVideo(child)}
        setVideo(build.frames[layer.breakpoint])
      }
      build.issues=build.issues.filter((i:any)=>!(i.code==='asset-pending' && i.node_id===layer.node_id && i.breakpoint===layer.breakpoint))
    }
    build.executable=!build.issues.some((i:any)=>i.severity==='blocked')
  }
}

export function sameWorkshopMedia(mapping:any, build:any) {
  const selected=Object.entries(mapping.workshop_media||{})
  const stored=(build.assets||[]).filter((a:any)=>a.workshop&&a.workshop.source!=='figma-export'&&a.media_role!=='poster')
  return stored.length===selected.length && selected.every(([slot,value])=>{
    const item=value as {version_id:string,alt:string,video_version_id?:string}
    const a=stored.find((a:any)=>a.id===slot)
    if(!a||typeof item?.alt!=='string'||a.alt!==item.alt.trim())return false
    if(!item.video_version_id)return a.media_role!=='clip'&&a.workshop.version_id===item.version_id
    return a.media_role==='clip'&&a.workshop.version_id===item.video_version_id&&build.assets.some((p:any)=>p.id===slot+':poster'&&p.workshop?.version_id===item.version_id)
  })
}

export async function originalClipResponse(admin:any, clip:any, headers:Record<string,string>) {
  if(!clip||clip.bucket!=='design-generated-video'||clip.mime_type!=='video/mp4'||!Number.isSafeInteger(clip.byte_length)||clip.byte_length<24||clip.byte_length>maxBytes)throw new FigmaReadError(404,'Shared website clip unavailable.')
  const {data,error}=await admin.storage.from(clip.bucket).download(clip.path)
  if(error||!data||data.size!==clip.byte_length)throw new FigmaReadError(409,'The retained clip changed.')
  const bytes=new Uint8Array(await data.arrayBuffer())
  try{inspectVideoReference(bytes,'video/mp4')}catch{throw new FigmaReadError(409,'The original is not a supported MP4 file.')}
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  if(digest!==clip.checksum)throw new FigmaReadError(409,'The retained clip changed.')
  return new Response(data,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(data.size)}})
}

export async function originalResponse(admin:any, row:any, headers:Record<string,string>) {
  if (!row) throw new FigmaReadError(404,'This approved Workshop version is unavailable in this project.')
  if (Number(row.byte_size)>maxBytes) throw new FigmaReadError(400,'This original exceeds the supported WordPress image size.')
  const {data,error}=await admin.storage.from(bucket).download(row.storage_path)
  if (error||!data||data.size<24||data.size>maxBytes) throw new FigmaReadError(409,'The original Workshop file could not be reopened.')
  const bytes=new Uint8Array(await data.arrayBuffer())
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  const view=new DataView(bytes.buffer)
  const width=view.getUint32(16),height=view.getUint32(20)
  if (hash!==row.review[0].object_checksum || [137,80,78,71,13,10,26,10].some((b,i)=>bytes[i]!==b) ||
      !width||!height||width*height>32000000) throw new FigmaReadError(409,'The original differs from the approved Workshop image.')
  return new Response(data,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(data.size)}})
}

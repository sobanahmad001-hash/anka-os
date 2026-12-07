// Display classification only; provider execution and signing remain server-authorized.
export const CREATIVE_FORMATS = Object.freeze([
  {id:'still',label:'Stills',availability:'Image generation and original export use the connected provider.'},
  {id:'carousel',label:'Carousels',availability:'Assemble 2–10 retained stills and export an ordered ZIP with its source manifest.'},
  {id:'video',label:'Reels / videos',availability:'Create silent reels from retained images/video with timing, crop and captions; preview/export with a supported browser. Provider video generation uses the existing Design workspace.'},
  {id:'gif',label:'GIFs',availability:'Assemble retained stills into a GIF preview and export. AI video-to-GIF conversion is not connected.'},
])
export function creativeOutputType(job) {
  if(job?.status!=='ready'||!job.outputs?.length)return 'pending'
  const types=job.outputs.map(output=>output.mime_type)
  if(types.every(type=>['image/png','image/jpeg'].includes(type)))return 'still'
  if(types.every(type=>['video/mp4','video/quicktime'].includes(type)))return 'video'
  if(types.every(type=>type==='image/gif'))return 'gif'
  return 'unsupported'
}
export function scopedCreativeRows(rows,{organizationId,engagementId,serviceId}) {
  if(!organizationId||!engagementId||!serviceId)throw Error('Select a project Design service')
  if(!Array.isArray(rows))throw Error('Creative library response is invalid')
  const seen=new Set()
  return rows.filter(row=>{
    const context=row?.request?.context
    if(!row.id||!row.operation_key||row.request.organization_id!==organizationId||context?.kind!=='engagement'||context.id!==engagementId||context.service_id!==serviceId)throw Error('Creative library scope changed')
    if(seen.has(row.id))return false
    seen.add(row.id);return true
  })
}

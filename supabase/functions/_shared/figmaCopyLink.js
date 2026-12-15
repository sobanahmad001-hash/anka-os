const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const orderApprovedFigmaCopy=approved=>approved.slice().sort((a,b)=>
  b.approved_at.localeCompare(a.approved_at)||b.version-a.version||b.version_id.localeCompare(a.version_id))
export async function figmaCopyChecksum(body){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),n=>n.toString(16).padStart(2,'0')).join('')
}
function copyRequest(mapping,requireChecksum=false){
  const version=mapping.content_version_id??null,checksum=mapping.content_checksum??null
  if(version===null){if(checksum!==null)throw Error('Copy checksum needs an approved content version.');return null}
  if(typeof version!=='string'||!uuid.test(version)||
    (checksum!==null&&(typeof checksum!=='string'||!/^[a-f0-9]{64}$/.test(checksum)))||
    (requireChecksum&&checksum===null))throw Error('Preview the exact approved copy before saving this mapping.')
  return {version_id:version,checksum}
}
export function sameFigmaCopyRequest(mapping,build){
  try{
    const requested=copyRequest(mapping,true),saved=build.source?.content??null
    if((mapping.design_version_id??null)!==(saved?.design_version_id??null))return false
    return requested===null?saved===null:requested.version_id===saved?.version_id&&requested.checksum===saved?.checksum
  }catch{return false}
}
export async function approvedFigmaCopy(db,org,project,mapping,requireChecksum=false,fileKey=null){
  const requested=copyRequest(mapping,requireChecksum)
  const {data:state,error}=await db.rpc('website_page_content_state',{
    p_org:org,p_project:project,p_page:mapping.page_id,p_version:requested?.version_id??null,
  })
  if(error||!Array.isArray(state?.approved))throw Error('Approved copy for this page could not be verified.')
  if(state.team_copy_version_id&&state.team_copy_version_id!==requested?.version_id)
    throw Error('Select the current approved team copy for this page.')
  const design=state.team_design
  if(design?(design.status!=='approved'||design.file_key!==fileKey||design.version_id!==mapping.design_version_id||
      design.desktop_id!==mapping.desktop||design.mobile_id!==mapping.mobile):mapping.design_version_id!=null)
    throw Error('Select the approved desktop and mobile frames for this page.')
  if(!requested){
    if(state.approved.length)throw Error('Select approved copy for this page before previewing the mapping.')
    return null
  }
  const approval=state.selected_approval
  if(approval?.version_id!==requested.version_id||!state.approved.some(v=>v.version_id===requested.version_id&&v.approval_id===approval.approval_id))
    throw Error('Select an exact approved content version attached to this page.')
  const {data:content,error:readError}=await db.rpc('work_content_version',{p_org:org,p_project:project,p_id:requested.version_id})
  if(readError||content?.id!==requested.version_id||typeof content.body!=='string')throw Error('The selected approved copy could not be read.')
  const checksum=await figmaCopyChecksum(content.body)
  if(requested.checksum!==null&&requested.checksum!==checksum)throw Error('Approved copy changed. Preview the mapping again.')
  return {version_id:requested.version_id,approval_id:approval.approval_id,checksum,...(design?{design_version_id:design.version_id}:{})}
}

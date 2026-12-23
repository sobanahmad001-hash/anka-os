// No tokens, markup or credentials in job receipts. The broker owns WordPress writes.
export async function digest(blocks){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(blocks))
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
}
export function collectFindings(rows){
 return rows.map(({width,images,errors,warnings})=>({
  width,images,issues:errors.length,warnings:warnings.length,
  detail:String(errors[0]||warnings[0]||'').slice(0,120)
 }))
}
function bound(job,draft){
 if(!draft||draft.site_id!==job.site_id||draft.origin!==job.origin||draft.post_id!==job.post_id)
  throw Error('Draft destination changed. Reconcile the WordPress binding.')
}
function verify(job,result,version,checksum){
 const wp=result.wordpress||result.draft
 bound(job,wp)
 if(result.published!==false||wp.status!=='draft'||!/^[0-9a-f]{64}$/.test(wp.version)||
    result.render_contract?.version_id!==version||result.render_contract?.payload_checksum!==checksum)
  throw Error('Private draft or approved source mismatch.')
 return wp
}
export async function executeBuild({version,checksum,checkpoint,call,check,progress=()=>{}}){
 let job=await checkpoint('claim')
 if(job.stage==='engineering')return {job}
 if(!job.expected_version){
  progress('Checking the bound draft and approved source…')
  const prepared=await call('prepare')
  const draft=verify(job,prepared,version,checksum)
  if(draft.figma_renderer!=='anka-figma-blocks-v1')throw Error('Editable Figma renderer required.')
  job=await checkpoint('reserve',{expected_version:draft.version})
 }
 if(!job.saved_version){
  progress('Saving editable blocks to the private draft…')
  const receipt=await call('save',{request_id:job.request_id,expected_version:job.expected_version})
  const wp=verify(job,receipt,version,checksum)
  if(!Number.isSafeInteger(wp.revision_id)||wp.revision_id<=0||!receipt.work?.version_id||
     !wp.blocks?.includes('<!-- wp:anka/figma-layer ')||
     await digest(wp.blocks)!==receipt.render_contract.blocks_sha256)
   throw Error('Missing revision, editable layers or matching Work receipt.')
  job=await checkpoint('saved',{saved_version:wp.version,revision_id:wp.revision_id,
   blocks_sha256:receipt.render_contract.blocks_sha256,receipt_id:receipt.work.version_id})
 }
 progress('Reopening the saved revision…')
 const preview=await call('preview')
 bound(job,preview)
 if(preview.version!==job.saved_version||preview.blocks_sha256!==job.blocks_sha256)
  throw Error('WordPress changed since the save. Reconcile both revisions before continuing.')
 const report=collectFindings(await check(preview))
 return {preview,job:await checkpoint('checked',{report})}
}

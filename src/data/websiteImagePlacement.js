export function imagePlacementIdentity(row) {
  return row ? {output_id:row.output_id,checksum:row.checksum,alt_text:row.alt_text} : null
}

export async function loadPlacementImage(row,{readCard,access,signal}) {
  const originals=await readCard(row.source_card_id)
  const saved=originals.find(r=>r.output_id===row.output_id&&r.checksum===row.checksum&&r.approved_at)
  if(!saved)throw Error('The approved original is no longer available.')
  const job=await access.read(saved.job)
  const image=job.outputs.find(o=>o.id===row.output_id&&o.checksum===row.checksum)
  if(!image||!['image/png','image/jpeg'].includes(image.mime_type))throw Error('The reviewed image format or checksum changed.')
  const response=await fetch(image.signed_url,{signal,credentials:'omit',referrerPolicy:'no-referrer'})
  if(!response.ok)throw Error('The image could not be opened.')
  const bytes=await response.arrayBuffer()
  if(bytes.byteLength!==image.byte_length)throw Error('The image size changed.')
  const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
  if(checksum!==row.checksum)throw Error('The original image bytes did not match their approval.')
  return new Blob([bytes],{type:image.mime_type})
}

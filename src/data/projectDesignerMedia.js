const types = new Set(['image/png', 'image/jpeg', 'video/mp4', 'video/quicktime'])
const maxFileSize = 30 * 1024 * 1024

export async function prepareReference(file, signal) {
  if (!file || !['image/png','image/jpeg'].includes(file.type) || !file.size || file.size > 5*1024*1024) {
    throw Error('Choose one PNG or JPEG up to 5 MB.')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  const header = file.type === 'image/png' ? [137,80,78,71,13,10,26,10] : [255,216,255]
  if (bytes.length !== file.size || !header.every((value,i) => value === bytes[i])) {
    throw Error('The file does not match its image type. Choose a PNG or JPEG.')
  }
  try {
    const bitmap = await createImageBitmap(file)
    bitmap.close()
  } catch { throw Error('This reference image could not be opened. Choose another PNG or JPEG.') }
  signal.throwIfAborted()
  return {file, bytes, request_id:crypto.randomUUID(), preview:URL.createObjectURL(file)}
}

export async function attachReference(reference, consent, invoke, signal) {
  if (consent !== true) throw Error('Confirm sharing this image with Higgsfield first.')
  signal.throwIfAborted()
  const {file, bytes, request_id} = reference
  const checksum = await sha256(bytes)
  signal.throwIfAborted()
  // Keep each chunk on a three-byte boundary to avoid padding in the middle.
  const chunks = []
  for (let i=0; i<bytes.length; i+=24576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  }
  const result = await invoke('attach', {request_id, mime_type:file.type, checksum, base64:chunks.join('')})
  signal.throwIfAborted()
  if (!result?.id || typeof result.id !== 'string' || result.checksum !== checksum) {
    throw Error('The uploaded image could not be verified. Try attaching it again.')
  }
  return {id:result.id, checksum, consent:true}
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('')
}

export function projectMediaClient(client, projectId, signal, deny) {
  return async (action, input = {}) => {
    signal.throwIfAborted()
    const {data, error} = await client.functions.invoke('project-design-media', {
      body: {...input, action, project_id: projectId}, signal,
    })
    signal.throwIfAborted()
    const response = error?.context
    if (response?.status === 401 || response?.status === 403 || data?.enabled === false) {
      deny()
      throw Error('Design access is unavailable.')
    }
    if (error) {
      let message
      try { message = (await response.clone().json()).error } catch { /* offline */ }
      throw Error(message || 'Workshop did not respond. Refresh the project to check its status.')
    }
    if (!data || data.error) throw Error(data?.error || 'Missing Workshop response.')
    return data
  }
}

export function confirmedRequest(quote, state) {
  const {selection, cost_microusd, expires_at} = quote
  if (!(Date.parse(expires_at) > Date.now())) throw Error('Price expired. Check the price again.')
  if (!state.can_generate || !state.available_kinds?.includes(selection.kind)) {
    throw Error('This format is unavailable for generation.')
  }
  const ref = selection.reference
  if (ref !== undefined && (!ref?.id || ref.consent !== true || !/^[a-f0-9]{64}$/.test(ref.checksum))) {
    throw Error('The reference image is missing or unconfirmed.')
  }
  if (!Number.isSafeInteger(cost_microusd) || cost_microusd <= 0 ||
      !Number.isSafeInteger(state.remaining_microusd) || cost_microusd > state.remaining_microusd) {
    throw Error('The price exceeds the available balance or could not be verified.')
  }
  return {...selection, cost_microusd}
}

export function originalReader(invoke) {
  return {async read(job) {
    if (job.local) return {outputs: job.outputs}
    const result = await invoke('original', {job_id: job.id})
    return {outputs: job.outputs.map(expected => {
      const row = result.outputs?.find(item => item.id === expected.id)
      if (!row || row.mime_type !== expected.mime_type || row.checksum !== expected.checksum ||
          row.byte_length !== expected.byte_length || !types.has(row.mime_type)) {
        throw Error('The original changed. Refresh the project.')
      }
      const url = new URL(row.signed_url || row.url)
      if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid original URL.')
      return {...expected, signed_url: url.href}
    })}
  }}
}

export async function localReelSource(file, signal) {
  if (!types.has(file.type) || !file.size || file.size > maxFileSize) {
    throw Error('Choose a PNG, JPEG, MP4 or MOV up to 30 MB.')
  }
  const checksum = await sha256(await file.arrayBuffer())
  signal.throwIfAborted()
  const id = 'local-' + crypto.randomUUID()
  return {
    id, local:true, status:'ready',
    outputs:[{id, local:true, label:'Local · ' + file.name, checksum, byte_length:file.size,
      mime_type:file.type, signed_url:URL.createObjectURL(file)}],
  }
}

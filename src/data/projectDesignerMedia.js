const types = new Set(['image/png', 'image/jpeg', 'video/mp4', 'video/quicktime'])
const maxFileSize = 30 * 1024 * 1024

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
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  signal.throwIfAborted()
  const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('')
  const id = 'local-' + crypto.randomUUID()
  return {
    id, local:true, status:'ready',
    outputs:[{id, local:true, label:'Local · ' + file.name, checksum, byte_length:file.size,
      mime_type:file.type, signed_url:URL.createObjectURL(file)}],
  }
}

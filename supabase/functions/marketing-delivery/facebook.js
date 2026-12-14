const numericPage = /^\d{1,32}$/
const postId = /^[\d_]{1,100}$/

export async function scheduleFacebook({pageId, token, caption, dueAt, image, publishNow=false}, {graphVersion, fetcher = fetch}) {
  if (!numericPage.test(pageId) || !/^v\d+\.\d+$/.test(graphVersion)) throw Error('Invalid Facebook destination')
  const body = new FormData()
  body.set('published', String(publishNow))
  if (!publishNow) body.set('scheduled_publish_time', String(Math.floor(Date.parse(dueAt) / 1000)))
  body.set(image ? 'caption' : 'message', caption)
  if (image) body.set('source', image, image.type === 'image/png' ? 'creative.png' : 'creative.jpg')
  let response, result
  try {
    response = await fetcher('https://graph.facebook.com/' + graphVersion + '/' + pageId + (image ? '/photos' : '/feed'), {
      method: 'POST', headers: {Authorization: 'Bearer ' + token}, body,
      redirect: 'error', signal: AbortSignal.timeout(30000),
    })
    result = await response.json()
  } catch {
    return {state: 'unknown', remoteId: null}
  }
  if (!response.ok && response.status < 500 && result?.error?.code && result.error.is_transient !== true) return {state: 'planned', remoteId: null}
  const id = result?.post_id || result?.id
  return response.ok && typeof id === 'string' && postId.test(id)
    ? {state: publishNow ? 'submitted' : 'scheduled', remoteId: id}
    : {state: 'unknown', remoteId: null}
}

export function verifyPageToken(debug, identity, {appId,pageId,now}) {
  const grant = debug?.granular_scopes?.find(scope => scope.scope === 'pages_manage_posts')
  if (!numericPage.test(pageId) || debug?.is_valid !== true || String(debug.app_id) !== appId ||
      debug.type !== 'PAGE' || identity?.id !== pageId || !identity.name ||
      !debug.scopes?.includes('pages_manage_posts') || !debug.scopes?.includes('pages_read_engagement') ||
      (debug.expires_at && debug.expires_at * 1000 <= now) ||
      (debug.data_access_expires_at && debug.data_access_expires_at * 1000 <= now) ||
      (grant?.target_ids && !grant.target_ids.includes(pageId))) throw Error('Use a valid Page publishing credential for this Page and app')
  return identity.name
}

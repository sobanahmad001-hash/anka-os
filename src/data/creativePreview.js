// Only embed recognized files. Rebuild the embed URL so share tokens, tracking
// parameters and other query values never flow into the frame.
export function figmaSource(value) {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !['figma.com','www.figma.com'].includes(url.hostname) ||
        url.username || url.password || url.port) return null
    const original = url.href
    const file = /^\/(design|file|board|proto|slides|deck)\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(url.pathname)
    // Never substitute a live embed for an explicitly linked historical version.
    if (!file || [...url.searchParams.keys()].some(k => /version/i.test(k))) return {original}
    const kind = file[1] === 'file' ? 'design' : file[1]
    const params = new URLSearchParams({'embed-host':'anka-os',theme:'system'})
    for (const key of ['node-id','starting-point-node-id']) {
      if (url.searchParams.has(key)) params.set(key,url.searchParams.get(key))
    }
    return {original,embed:'https://embed.figma.com/'+kind+'/'+file[2]+'?'+params}
  } catch { return null }
}

export function designMedia(name) {
  if (/\.(png|jpe?g|webp|avif|gif)$/i.test(name)) return 'image'
  if (/\.(mp4|m4v|mov|webm)$/i.test(name)) return 'video'
  return null
}

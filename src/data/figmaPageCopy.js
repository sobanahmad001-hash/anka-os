function normalizeWording(value) {
  return value.normalize('NFC').replace(/\s+/gu,' ').trim()
}

function frameWording(frame) {
  if (!frame) return ''
  const parts=[]
  function collect(node) {
    if (typeof node.text==='string') parts.push(node.text)
    for (const child of node.children||[]) collect(child)
  }
  collect(frame)
  return normalizeWording(parts.join(' '))
}

export function compareFigmaPageCopy(body, frames) {
  const passages=body.split(/\r?\n/u).map(normalizeWording).filter(Boolean)
  const compared={}
  for (const mode of ['desktop','mobile']) {
    const wording=frameWording(frames[mode])
    let offset=0
    const missing=[]
    for (const passage of passages) {
      // Match complete words even when Figma splits text across adjacent layers.
      const literal = passage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const start = /^[\p{L}\p{M}\p{N}]/u.test(passage) ? '(?<![\\p{L}\\p{M}\\p{N}])' : ''
      const end = /[\p{L}\p{M}\p{N}]$/u.test(passage) ? '(?![\\p{L}\\p{M}\\p{N}])' : ''
      const matcher = new RegExp(start + literal + end, 'gu')
      matcher.lastIndex = offset
      if (matcher.test(wording)) offset = matcher.lastIndex
      else missing.push(passage)
    }
    compared[mode]={wording,missing}
  }
  return {count:passages.length,...compared}
}

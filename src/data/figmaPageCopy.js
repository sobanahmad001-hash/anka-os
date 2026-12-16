function normalizeWording(value) {
  return value.normalize('NFC').replace(/\s+/gu,' ').trim()
}

function frameWording(frame) {
  if (!frame) return ''
  const parts=[]
  function collect(node) {
    if (node.kind==='disclosure'&&typeof node.summary==='string') parts.push(node.summary)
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
    // Keep the earliest end for every length of ordered match. A menu label
    // found again in the footer must not advance every subsequent line past it.
    const best=[{end:0}]
    let longest=best[0]
    for (const [index,passage] of passages.entries()) {
      // Match complete words even when Figma splits text across adjacent layers.
      const literal = passage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const start = /^[\p{L}\p{M}\p{N}]/u.test(passage) ? '(?<![\\p{L}\\p{M}\\p{N}])' : ''
      const end = /[\p{L}\p{M}\p{N}]$/u.test(passage) ? '(?![\\p{L}\\p{M}\\p{N}])' : ''
      const matcher = new RegExp(start + literal + end, 'gu')
      const updates=[]
      while(matcher.test(wording)){
        const startAt=matcher.lastIndex-passage.length
        let lo=0,hi=best.length
        while(lo<hi){
          const mid=(lo+hi)>>>1
          if(best[mid].end<=startAt)lo=mid+1
          else hi=mid
        }
        if(!updates[lo]&&(!best[lo]||matcher.lastIndex<best[lo].end)){
          updates[lo]={index,end:matcher.lastIndex,previous:best[lo-1]}
        }
        if(lo===best.length)break
      }
      updates.forEach((entry,length)=>{
        if(length===best.length)longest=entry
        best[length]=entry
      })
    }
    const matched=new Set()
    for(let cur=longest;cur.previous;cur=cur.previous)matched.add(cur.index)
    const missing=passages.filter((_,index)=>!matched.has(index))
    compared[mode]={wording,missing}
  }
  return {count:passages.length,...compared}
}

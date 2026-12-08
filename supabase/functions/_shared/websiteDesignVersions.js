// Protected sections include copy, layout and referenced media, never only text.
export function mergeWebsiteDesignEdit(proposal, base, protectedKeys = [], edit = null) {
  const next = structuredClone(proposal)
  if (!base) return next
  if (edit?.mode === 'visual') {
    if (!base.layout.sections.some(s=>s.source_key===edit.section)) throw Error('Unknown selected section')
    const result=structuredClone(base)
    // Copy, URLs, brand tokens, other sections and approved media remain exact.
    // Only the selected section's supported layout controls can be proposed.
    if (!protectedKeys.includes(edit.section)) {
      const generated=next.layout.sections.find(s=>s.source_key===edit.section)
      if(!generated)throw Error('Selected section missing from response')
      const target=result.layout.sections.find(s=>s.source_key===edit.section)
      for(const key of ['component','surface','desktop','mobile','effects'])if(Object.hasOwn(generated,key))target[key]=structuredClone(generated[key])
    }
    return result
  }
  const keys = new Set(protectedKeys)
  if (keys.size !== protectedKeys.length || [...keys].some(key => !base.content.sections.some(s => s.key === key))) throw Error('Unknown protected section')
  const content = new Map(next.content.sections.map(s => [s.key, s]))
  const layout = new Map(next.layout.sections.map(s => [s.source_key, s]))
  const media = new Map(next.media.map(m => [m.key, m]))
  for (const key of keys) {
    const plan = base.layout.sections.find(s => s.source_key === key)
    content.set(key, structuredClone(base.content.sections.find(s => s.key === key)))
    layout.set(key, structuredClone(plan))
    if (plan.media_key) media.set(plan.media_key, structuredClone(base.media.find(m => m.key === plan.media_key)))
  }
  const order = [...base.layout.sections.map(s => s.source_key).filter(k => layout.has(k)), ...next.layout.sections.map(s => s.source_key).filter(k => !base.layout.sections.some(s => s.source_key === k))]
  next.layout.sections = order.map(k => layout.get(k))
  next.content.sections = order.map(k => content.get(k))
  const usedMedia = new Set(next.layout.sections.map(s => s.media_key).filter(Boolean))
  next.media = [...media.values()].filter(m => usedMedia.has(m.key))
  return next
}

export function updateWebsiteDesignSection(proposal, key, changes) {
  const next = structuredClone(proposal)
  const section = next.content.sections.find(s => s.key === key)
  const plan = next.layout.sections.find(s => s.source_key === key)
  if (!section || !plan) throw Error('Select an existing page section')
  for (const field of ['eyebrow','heading','paragraphs','items','action','secondary_action']) if (Object.hasOwn(changes, field)) section[field] = structuredClone(changes[field])
  for (const field of ['component','surface','media_key','desktop','mobile','effects']) if (Object.hasOwn(changes, field)) plan[field] = structuredClone(changes[field])
  return next
}


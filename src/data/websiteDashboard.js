import {displayPageTitle} from './projectWorkPipeline.js'

export const targetsFor = page => (page.mode === 'undecided'
  ? (page.sourceTargets || []).map(t => ({...t, query:t.source?.term}))
  : page.targets || []).filter(t => t.query)

export function inventoryHierarchy(pages, plan = {}) {
  const groups = (plan.groups || []).map(g => ({...g, kind:'group'}))
  const placements = plan.placements || {}
  const paths = new Map(pages.map(p => [p.path?.replace(/\/$/, ''), p.id]))
  const categories = new Map()
  const rows = pages.map(p => {
    let parent = placements[p.id] || ''
    if (!Object.hasOwn(placements,p.id)) {
      const parts = (p.path || '').split('/').filter(Boolean)
      if (parts.length > 1) {
        for (let end = parts.length - 1; end > 0 && !parent; end--) {
          parent = paths.get('/' + parts.slice(0,end).join('/')) || ''
        }
        if (!parent) {
          parent = 'path:/' + parts[0]
          categories.set(parent,{key:parent,parent:'',kind:'group',label:parts[0].replaceAll('-',' ')})
        }
      }
    }
    return {kind:'page', key:p.id, label:displayPageTitle(p.title)||p.path, path:p.path, parent, page:p}
  })
  // Saved placements take precedence, including when an inferred ancestor would form a cycle.
  const nodes = new Map([...groups,...categories.values(),...rows].map(n => [n.key,n]))
  for (const r of rows) {
    if (Object.hasOwn(placements,r.key)) continue
    let id = r.parent
    const seen = new Set([r.key])
    while (id && nodes.has(id)) {
      if (seen.has(id)) {r.parent = ''; break}
      seen.add(id); id = nodes.get(id).parent
    }
  }
  return {groups:[...groups,...categories.values()],rows}
}

export function categoryGroups(pages,plan) {
  const {rows,groups} = inventoryHierarchy(pages,plan)
  const nodes = new Map([...groups,...rows].map(r=>[r.key,r]))
  const parents = new Set([...nodes.values()].map(r=>r.parent))
  const grouped = new Map()
  for (const r of rows) {
    let n = r
    const seen = new Set()
    while (nodes.has(n.parent) && !seen.has(n.parent)) {seen.add(n.key);n=nodes.get(n.parent)}
    const id = n.key !== r.key || parents.has(n.key) ? n.key : ''
    if (!grouped.has(id)) grouped.set(id,{id,label:id?n.label:'Top-level pages',pages:[]})
    grouped.get(id).pages.push(r.page)
  }
  return [...grouped.values()]
}

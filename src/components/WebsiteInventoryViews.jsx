import { useEffect, useState } from 'react'
import './websiteInventoryViews.css'
import { displayPageTitle } from '../data/projectWorkPipeline.js'
import { supabase } from '../lib/supabase.js'
import WebsiteKeywordMap from './WebsiteKeywordMap.jsx'
import WebsiteDesignCanvas from './WebsiteDesignCanvas.jsx'

const root = ''
const emptyPlan = { groups: [], placements: {}, revision: 0 }
export function WebsiteStructureDiagram({ project, groups, rows, onOpenPage }) {
  const byParent = new Map()
  const known = new Set(rows.map(r => r.key))
  const unassigned = []
  for (const row of rows) {
    if (row.parent && !known.has(row.parent)) { unassigned.push(row); continue }
    if (!byParent.has(row.parent)) byParent.set(row.parent, [])
    byParent.get(row.parent).push(row)
  }
  const roots = byParent.get(root) || []
  const topPages = roots.filter(row => row.kind === 'page')
  function branch(row) {
    const children = byParent.get(row.key) || []
    return <li key={row.key}><div className="structure-node">
      {row.kind === 'page'
        ? <button className="structure-page" onClick={() => onOpenPage(row.key)}><strong>{row.label}</strong><span>{row.path}</span></button>
        : <strong>{row.label}</strong>}
      {children.length ? <details><summary>{children.length} {children.length === 1 ? 'child' : 'children'}</summary><ul>{children.map(branch)}</ul></details>
        : row.kind === 'group' && <small>No pages assigned</small>}</div></li>
  }
  return <div className="structure-map" role="group" aria-label="Website hierarchy">
      <div className="structure-root"><strong>{project.name || 'Website'}</strong><span>{groups.length} {groups.length === 1 ? 'category' : 'categories'} · {topPages.length} top-level {topPages.length === 1 ? 'page' : 'pages'}</span></div>
      {!groups.length && topPages.length > 0 && <p className="structure-hint">Use Edit structure to organize pages into categories.</p>}
      {roots.length > 0 && <ul className="structure-roots">{roots.map(branch)}</ul>}
      {unassigned.length > 0 && <section><h3>Unassigned</h3><ul>{unassigned.map(branch)}</ul></section>}
      {!rows.length && <p>Add a category or import the first page to start your website structure.</p>}
      </div>
}

function ProductStructure({ title, pages, project, onOpenPage, onManageInventory }) {
  const [plan, setPlan] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [group, setGroup] = useState('')
  const [parent, setParent] = useState(root)
  const [page, setPage] = useState('')
  const [reload, setReload] = useState(0)
  const args = { p_org: project.organization_id, p_project: project.id }
  useEffect(() => {
    let active = true
    setPlan(null)
    setMessage('')
    supabase.rpc('read_website_product_tree', { p_org: project.organization_id, p_project: project.id })
      .then(({ data, error }) => { if (active) { setPlan(error ? null : data || emptyPlan); setMessage(error?.message || '') } })
      .catch(error => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [project.id, project.organization_id, reload])
  async function save(change) {
    setBusy(true)
    try {
      const result = await supabase.rpc('change_website_product_tree', { ...args, p_revision: plan.revision, p_change: change })
      if (result.error) throw result.error
      setPlan(result.data)
      setGroup('')
      setMessage('Structure saved.')
    } catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  const groups = (plan?.groups || []).map(group => ({ ...group, kind: 'group' }))
  const placements = plan?.placements || {}
  const pageRows = pages.map(p => ({ kind: 'page', key: p.id, label: displayPageTitle(p.title) || p.path, path: p.path, parent: placements[p.id] || root }))
  const rows = [...groups, ...pageRows]
  return <section className="website-inventory-view" aria-label={title}><h2>{title}</h2>
    {message && <p role="status">{message} <button onClick={() => setReload(n => n + 1)}>Reload structure</button></p>}
    {plan ? <>      <details><summary>Edit structure</summary>
        <label>Parent <select value={parent} onChange={e => setParent(e.target.value)}>
          <option value="">Website root</option>{rows.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
        <form onSubmit={e => { e.preventDefault(); save({ action: 'add_group', label: group.trim(), parent }) }}>
          <label>Group name <input value={group} maxLength={100} onChange={e => setGroup(e.target.value)} /></label>
          <button disabled={busy || !group.trim()}>Add group</button></form>
        <form onSubmit={e => { e.preventDefault(); save({ action: 'place_page', page, parent }) }}>
          <label>Existing page <select value={page} onChange={e => setPage(e.target.value)}><option value="">Choose page</option>
            {pageRows.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
          <button disabled={busy || !page || page === parent}>Move page here</button></form>
      </details><WebsiteStructureDiagram project={project} groups={groups} rows={rows} onOpenPage={onOpenPage}/></> : !message && <p role="status">Loading structure…</p>}
    <button onClick={onManageInventory}>Add or import pages</button></section>
}
export default function WebsiteInventoryViews({ view, pages = [], workspace, loading, error, onOpenPage, onManageInventory }) {
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(50)
  if (loading) return <p role="status">Loading website pages…</p>
  if (error) return <p role="alert">{String(error.message || error)}</p>
  if (view === 'designs') return <WebsiteDesignCanvas key={workspace.project.id} project={workspace.project} pages={pages} onManageInventory={onManageInventory}/>
  if (view === 'keywords') return <WebsiteKeywordMap project={workspace.project} pages={pages} onOpenPage={onOpenPage}/>
  if (view === 'structure') return <ProductStructure title="Site structure" key={workspace.project.id} project={workspace.project} pages={pages} onOpenPage={onOpenPage} onManageInventory={onManageInventory}/>
  const visible = pages.filter(p => [displayPageTitle(p.title), p.path].some(v => v?.toLowerCase().includes(search.trim().toLowerCase())))
  return <section className="website-inventory-view" aria-label="Web pages"><h2>Web pages</h2><label>Find a page <input type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(50) }}/></label>
    <button onClick={onManageInventory}>Manage inventory</button><p>{visible.length} pages</p>
    <div className="overflow-x-auto"><table><thead><tr><th>Page</th><th>Path</th><th>Status</th></tr></thead><tbody>
      {visible.slice(0, limit).map(p => <tr key={p.id}><td><button onClick={() => onOpenPage(p.id)}>{displayPageTitle(p.title) || p.path}</button></td><td>{p.path}</td><td>{p.state || 'Unspecified'}</td></tr>)}
    </tbody></table></div>{visible.length > limit && <button onClick={() => setLimit(n => n + 50)}>Show more pages</button>}
    {!visible.length && <p>{search ? 'No matching pages.' : 'Add or import your first page.'}</p>}</section>
}


import { useEffect, useState } from 'react'
import './websiteInventoryViews.css'
import { supabase } from '../lib/supabase.js'

const root = ''
const emptyPlan = { groups: [], placements: {}, revision: 0 }
function ProductStructure({ pages, project, onOpenPage, onManageInventory }) {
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
  const groups = plan?.groups || []
  const placements = plan?.placements || {}
  const pageRows = pages.map(p => ({ key: p.id, label: p.title || p.path, path: p.path, parent: placements[p.id] || root }))
  const rows = [...groups, ...pageRows]
  const byParent = new Map()
  const known = new Set(rows.map(r => r.key))
  for (const row of rows) {
    const key = known.has(row.parent) ? row.parent : root
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(row)
  }
  function children(key) {
    return <ul>{(byParent.get(key) || []).map(row => <li key={row.key}>
      {byParent.has(row.key) ? <details><summary>{row.label}</summary>
        {row.path && <button onClick={() => onOpenPage(row.key)}>Open page details</button>}{children(row.key)}</details>
        : row.path ? <button onClick={() => onOpenPage(row.key)}>{row.label}</button> : <span>{row.label} · Empty group</span>}
    </li>)}</ul>
  }
  return <section className="website-inventory-view" aria-label="Product structure"><h2>Product structure</h2>
    {message && <p role="status">{message} <button onClick={() => setReload(n => n + 1)}>Reload structure</button></p>}
    {plan ? <>{children(root)}
      <details><summary>Edit structure</summary>
        <label>Parent <select value={parent} onChange={e => setParent(e.target.value)}>
          <option value="">Website root</option>{rows.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
        <form onSubmit={e => { e.preventDefault(); save({ action: 'add_group', label: group.trim(), parent }) }}>
          <label>Group name <input value={group} maxLength={100} onChange={e => setGroup(e.target.value)} /></label>
          <button disabled={busy || !group.trim()}>Add group</button></form>
        <form onSubmit={e => { e.preventDefault(); save({ action: 'place_page', page, parent }) }}>
          <label>Existing page <select value={page} onChange={e => setPage(e.target.value)}><option value="">Choose page</option>
            {pageRows.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
          <button disabled={busy || !page || page === parent}>Move page here</button></form>
      </details></> : !message && <p role="status">Loading structure…</p>}
    <button onClick={onManageInventory}>Add or import pages</button></section>
}
export default function WebsiteInventoryViews({ view, pages = [], workspace, loading, error, onOpenPage, onManageInventory }) {
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(50)
  if (loading) return <p role="status">Loading website pages…</p>
  if (error) return <p role="alert">{String(error.message || error)}</p>
  if (view === 'structure') return <ProductStructure key={workspace.project.id} project={workspace.project} pages={pages} onOpenPage={onOpenPage} onManageInventory={onManageInventory}/>
  const visible = pages.filter(p => [p.title, p.path].some(v => v?.toLowerCase().includes(search.trim().toLowerCase())))
  return <section className="website-inventory-view" aria-label="Web pages"><h2>Web pages</h2><label>Find a page <input type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(50) }}/></label>
    <button onClick={onManageInventory}>Manage inventory</button><p>{visible.length} pages</p>
    <div className="overflow-x-auto"><table><thead><tr><th>Page</th><th>Path</th><th>Status</th></tr></thead><tbody>
      {visible.slice(0, limit).map(p => <tr key={p.id}><td><button onClick={() => onOpenPage(p.id)}>{p.title || p.path}</button></td><td>{p.path}</td><td>{p.state || 'Unspecified'}</td></tr>)}
    </tbody></table></div>{visible.length > limit && <button onClick={() => setLimit(n => n + 50)}>Show more pages</button>}
    {!visible.length && <p>{search ? 'No matching pages.' : 'Add or import your first page.'}</p>}</section>
}

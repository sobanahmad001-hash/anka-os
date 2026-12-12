import {useRef, useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {foundationDestinations, isFoundationCard, startFoundationCard} from '../data/projectBrandFoundation.js'
import {cardDestination} from '../data/departmentCards.js'
import BrandWorksheet from './BrandWorksheet.jsx'
import WorkCardAssets from './WorkCardAssets.jsx'

export default function ProjectBrandFoundationStart({workspace, rows, error, preferredKey, onRefresh, onSetup}) {
  const {project} = workspace
  const [chosen, setChosen] = useState('')
  const [text, setText] = useState('')
  const [selection, setSelection] = useState('')
  const [created, setCreated] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const request = useRef(null)
  const matches = (rows || []).filter(isFoundationCard)
  const selected = matches.find(row => row.key === (chosen || preferredKey))
    || (matches.length === 1 ? matches[0] : null)
  const key = selected?.key || created?.key
  if (!key && error) return <p role="alert">{error}</p>
  if (!key && !rows) return <p role="status">Loading the brand foundation…</p>
  if (!key && matches.length > 1) return <section><h3>Choose a brand foundation</h3>
    {matches.map(row => <button type="button" key={row.key} onClick={() => setChosen(row.key)}>
      {row.title} · {row.workStatus || row.status}
    </button>)}</section>
  if (key) {
    const item = workspace.engagementWorkItems?.find(row => key === 'engagement_work_item:' + row.id)
    return <section key={key}>
      {created?.keepText && <details open><summary>Your unsaved positioning</summary><p>{text}</p></details>}
      <BrandWorksheet key={key} project={project} cardKey={key} kind="foundation"
        positioning={item?.description || created?.description}/>
      <Link to={cardDestination(project.id, key, true)}>Draft with Workshop</Link>
      <details><summary>Foundation sources and work cards</summary>
        {matches.map(row => <Link key={row.key} to={cardDestination(project.id, row.key)}>{row.title}</Link>)}
        <WorkCardAssets project={project} cardKey={key}/>
      </details>
    </section>
  }
  const destinations = foundationDestinations(workspace)
  const optionKey = d => d.service.id + ':' + d.stream.id
  const destination = destinations.find(d => optionKey(d) === selection)
    || (destinations.length === 1 ? destinations[0] : null)
  const existing = (workspace.deliverables || []).find(d => d.workstream_id === destination?.stream.id
    && d.title?.trim().toLowerCase() === 'brand foundation')
  async function start(event) {
    event.preventDefault()
    if (lock.current || !destination || !text.trim()) return
    lock.current = true
    setBusy(true)
    setNotice('')
    request.current ??= crypto.randomUUID()
    try {
      const {row, savedPositioning} = await startFoundationCard(supabase, {project, destination,
        serviceIds:[...new Set(destinations.map(d => d.service.id))], existingId:existing?.id,
        requestId:request.current, positioning:text.trim()})
      const cardKey = 'engagement_work_item:' + row.work_item_id
      setChosen(cardKey)
      setCreated({key:cardKey, description:row.work_items?.description, keepText:!savedPositioning})
      onRefresh?.()
    } catch (e) {
      setNotice(e.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (project.archived_at) return <p>This project is archived. Its existing work remains available to review.</p>
  if (!destinations.length) return <section><h3>Start the brand foundation</h3>
    <p>A branded deliverable needs a planned or active branding service and a matching workstream.</p>
    <Link to="?tab=branding-work&amp;workView=pipeline&amp;designBranch=guidelines">Open Branding work cards</Link>
    {onSetup && <button type="button" onClick={onSetup}>Review project scope</button>}</section>
  return <form className="brand-worksheet" onSubmit={start}>
    <h3>Start the brand foundation</h3>
    <label>Offer and positioning<textarea required maxLength={3200} value={text} disabled={busy}
      placeholder="Who do you serve, and why do they choose you?"
      onChange={event => setText(event.target.value)}/></label>
    {destinations.length > 1
      ? <label>Save under<select value={selection} disabled={busy} required onChange={event => setSelection(event.target.value)}>
          <option value="">Choose a project service and workstream</option>
          {destinations.map(d => <option key={optionKey(d)} value={optionKey(d)}>{d.service.service_catalog.name} · {d.stream.name}</option>)}
        </select></label>
      : <p>{destination.service.service_catalog.name} · {destination.stream.name}</p>}
    <p>{existing ? 'The existing Brand foundation deliverable will be linked to its Work card.' : 'Saving creates the Brand foundation Work card and opens its worksheet.'}</p>
    <button type="submit" className="workspace-button" disabled={busy || !destination || !text.trim()}>
      {busy ? 'Opening worksheet…' : 'Save and open worksheet'}
    </button>
    {notice && <p role="alert">{notice}</p>}
  </form>
}

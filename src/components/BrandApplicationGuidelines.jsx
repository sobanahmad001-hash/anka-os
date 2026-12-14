import {useEffect, useRef, useState} from 'react'
import DesignSourceAssignment from './DesignSourceAssignment.jsx'
import {Link, useSearchParams} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {brandApplications, brandApplicationRequest, loadBrandApplication, saveBrandApplication} from '../data/brandApplicationGuidelines.js'
import {brandGuidelinePath, brandGuidelineReturn} from '../data/brandGuidelineContext.js'
import {cardDestination} from '../data/departmentCards.js'
import {isFoundationCard} from '../data/projectBrandFoundation.js'
import './brandApplicationGuidelines.css'

const foundationUrl = '?tab=work&workView=pipeline&pipelineService=branding&brandView=foundation'

function GuidelineForm({project, kind, card}) {
  const {title, fields:sections} = brandApplications[kind]
  const [current, setCurrent] = useState(null)
  const [fields, setFields] = useState({})
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [conflict, setConflict] = useState(false)
  const pending = useRef(null)
  const lock = useRef(false)
  const {id, organization_id} = project
  const cardKey = card.key
  useEffect(() => {
    const controller = new AbortController()
    loadBrandApplication(supabase, {project:{id, organization_id}, cardKey, kind, signal:controller.signal})
      .then(snapshot => {
        if (controller.signal.aborted) return
        setCurrent(snapshot)
        setFields(snapshot.fields)
        setEditing(!snapshot.version)
      }).catch(reason => {if (!controller.signal.aborted) setError(reason.message)})
    return () => controller.abort()
  }, [id, organization_id, cardKey, kind, reload])

  function loadAgain() {
    pending.current = null
    setCurrent(null)
    setError('')
    setNotice('')
    setConflict(false)
    setReload(count => count + 1)
  }

  async function save(event) {
    event.preventDefault()
    if (lock.current || !current || project.archived_at) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      pending.current ??= await brandApplicationRequest({project, cardKey, kind, fields, version:current.version})
      const version = await saveBrandApplication(supabase, pending.current)
      pending.current = null
      setCurrent({fields, version})
      setEditing(false)
      setNotice('Saved and reopened.')
    } catch (reason) {
      // The server rejects a stale predecessor or another user's simultaneous first save.
      if (reason.code === '40001' || /conflicts with an existing revision/i.test(reason.message)) {
        setConflict(true)
        setError('A newer version was saved. Copy any edits you want to keep before loading it.')
      } else {
        setError(reason.message)
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const readOnly = Boolean(project.archived_at)
  const hasEdits = current && sections.some(([key]) => (current.fields[key] || '') !== (fields[key] || ''))
  return <>
    <div className="brand-application-source">
      <Link to={foundationUrl + '&pipelineCard=' + encodeURIComponent(cardKey)}>Shared brand foundation</Link>
      <Link to={cardDestination(project.id, cardKey)}>Source Work card</Link>
    </div>
    {error && <p role="alert">{error}</p>}
    {!current && (error ? <button type="button" onClick={loadAgain}>Retry loading guidelines</button> : <p role="status">Loading guidelines…</p>)}
    {current && <>
      <header className="brand-application-toolbar">
        <span>{current.version ? 'Saved draft · version ' + current.version.number : 'No saved draft yet'}</span>
        {!editing && !readOnly && <button type="button" onClick={() => {setEditing(true); setNotice('')}}>Edit guidelines</button>}
      </header>
      {readOnly && <p>This project is archived. Its saved guidelines are available to read.</p>}
      {editing && !readOnly ? <form className="brand-application-form" onSubmit={save} aria-label={'Edit ' + title}>
        {sections.map(([key, hint]) => <label key={key}>{key}
          <textarea rows={3} maxLength={3200} value={fields[key] || ''} placeholder={hint}
            readOnly={busy || Boolean(pending.current)} onChange={event => setFields({...fields, [key]:event.target.value})}/>
        </label>)}
        <div className="brand-application-actions">
          {conflict ? <button type="button" onClick={loadAgain}>Replace my edits with the saved version</button>
            : <button type="submit" disabled={busy || !hasEdits || !Object.values(fields).some(value => value.trim())}>
              {busy ? 'Saving…' : pending.current ? 'Retry save' : 'Save guidelines'}
            </button>}
          {!pending.current && current.version && !busy && <button type="button" onClick={() => {
            setFields(current.fields); setEditing(false); setError('')
          }}>Cancel</button>}
        </div>
      </form> : current.version && <dl className="brand-application-values">
        {sections.filter(([name]) => fields[name]).map(([name]) => <div key={name}><dt>{name}</dt><dd>{fields[name]}</dd></div>)}
      </dl>}
    </>}
    {notice && <p role="status">{notice}</p>}
  </>
}

function BrandApplication({project, rows, error, kind}) {
  const [params] = useSearchParams()
  const [selected, setSelected] = useState('')
  const {title, description} = brandApplications[kind]
  const back = brandGuidelineReturn(project.id, kind, params)
  const matches = [...new Map((rows || []).filter(isFoundationCard).map(row => [row.key, row])).values()]
  const card = matches.find(row => row.key === selected) || (matches.length === 1 ? matches[0] : null)
  return <section aria-label={title} className="workspace-card brand-application">
    {back && <Link to={back.href}>{back.label}</Link>}
    <DesignSourceAssignment projectId={project.id} kind={'guideline_'+kind} sourceId={project.id}/>
    <p>{description} <Link to={brandGuidelinePath(project.id, 'general')}>View general brand guidelines</Link></p>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">Loading project work…</p> : <>
      {matches.length > 1 && <label>Shared brand foundation
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a source Work card</option>
          {matches.map(row => <option key={row.key} value={row.key}>{row.title} · {row.workStatus || row.status} · {row.key.split(':')[1].slice(0,8)}</option>)}
        </select>
      </label>}
      {card ? <GuidelineForm key={card.key} project={project} kind={kind} card={card}/>
        : !matches.length && <p>Start with the project’s shared foundation. <Link to={foundationUrl}>Set up brand foundation</Link></p>}
    </>}
  </section>
}

export default function BrandApplicationGuidelines(props) {
  return <BrandApplication key={[props.project.organization_id, props.project.id, props.kind].join(':')} {...props}/>
}

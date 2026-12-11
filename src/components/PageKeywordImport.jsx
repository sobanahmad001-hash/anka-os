import {useState} from 'react'
import {parseImportCsv, parseImportXlsx} from '../data/projectSpreadsheetSource.js'

const labels = {
  query: ['keyword', 'keywords', 'query', 'search term', 'target keyword'],
  intent: ['intent', 'search intent'],
  locale: ['locale', 'language and region'],
  role: ['role', 'keyword role'],
  url: ['url', 'page url', 'target url', 'landing page', 'page path'],
}
const clean = value => String(value ?? '').trim()
const normalized = value => clean(value).toLowerCase()
const identity = (query, locale) => JSON.stringify([normalized(query), normalized(locale)])

function readSheet(sheet, pageUrl, existing, defaultLocale) {
  const header = sheet.rows.findIndex(row => row.cells.some(cell => labels.query.includes(normalized(cell))))
  if (header < 0) throw Error('Add a Keyword column to this sheet.')
  const headings = sheet.rows[header].cells.map(normalized)
  const columns = Object.fromEntries(Object.entries(labels).map(([key, names]) => [key, headings.findIndex(h => names.includes(h))]))
  const current = new URL(pageUrl)
  const path = url => url.origin + url.pathname.replace(/\/$/, '') + url.search
  const seen = new Set(existing.map(t => identity(t.query, t.locale)))
  const rows = []
  let duplicates = 0, otherPages = 0, formulas = 0
  for (const row of sheet.rows.slice(header + 1)) {
    const value = key => clean(row.cells[columns[key]])
    const query = value('query')
    if (!query || labels.query.includes(normalized(query))) continue
    if (sheet.formulas?.some(f => f.row === row.row && Object.values(columns).includes(f.column - 1)) || /^[=]/.test(query)) { formulas++; continue }
    if (value('url')) {
      let target
      try { target = new URL(value('url'), current) } catch { otherPages++; continue }
      if (path(target) !== path(current)) { otherPages++; continue }
    }
    const locale = value('locale') || defaultLocale
    const key = identity(query, locale)
    if (seen.has(key)) { duplicates++; continue }
    seen.add(key)
    rows.push({query, locale, intent:value('intent'), role:normalized(value('role')) === 'primary' ? 'primary' : 'supporting'})
  }
  return {rows, duplicates, otherPages, formulas}
}

export default function PageKeywordImport({page, targets, onReview, onCancel}) {
  const [sheets, setSheets] = useState([])
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState(new Set())
  const [locale, setLocale] = useState(targets[0]?.locale || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  let preview, problem
  try { if (sheets[index]) preview = readSheet(sheets[index], page.url, targets, locale) }
  catch (e) { problem = e.message }
  async function open(file) {
    if (!file) return
    setBusy(true); setError(''); setSheets([]); setSelected(new Set())
    try {
      if (file.size > 2 * 1024 * 1024) throw Error('Choose a file of up to 2 MB.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      let book
      if (/\.xlsx$/i.test(file.name)) book = parseImportXlsx(bytes)
      else if (/\.csv$/i.test(file.name)) book = parseImportCsv(bytes)
      else throw Error('Choose an Excel (.xlsx) or CSV file.')
      const visible = book.sheets.filter(s => !s.hidden && s.rows.length)
      if (!visible.length) throw Error('There are no visible data sheets.')
      setSheets(visible); setIndex(0)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  const picked = preview?.rows.filter(r => selected.has(identity(r.query,r.locale))) || []
  const fits = picked.length + targets.length <= 200
  return <section className="workspace-card p-4 space-y-3" aria-label="Import page keywords">
    <h4>Import keywords for {page.path}</h4>
    <label>Excel or CSV <input type="file" accept=".xlsx,.csv" disabled={busy} onChange={e => open(e.target.files[0])}/></label>
    {sheets.length > 0 && <div className="flex flex-wrap gap-3">
      <label>Sheet <select value={index} onChange={e => {setIndex(Number(e.target.value)); setSelected(new Set())}}>{sheets.map((s,i) => <option key={i} value={i}>{s.name}</option>)}</select></label>
      <label>Default locale <input value={locale} placeholder="en-GB" maxLength={60} onChange={e => {setLocale(e.target.value); setSelected(new Set())}}/></label>
    </div>}
    {(error || problem) && <p role="alert">{error || problem}</p>}
    {preview && <>
      <p>{preview.rows.length} available · {preview.duplicates} duplicates · {preview.otherPages} for another or invalid URL · {preview.formulas} formula rows skipped</p>
      <label><input type="checkbox" checked={!!preview.rows.length && picked.length === preview.rows.length} onChange={e => setSelected(e.target.checked ? new Set(preview.rows.map(r => identity(r.query,r.locale))) : new Set())}/> Select all for this page</label>
      <ul className="max-h-64 overflow-auto">{preview.rows.map(r => {
        const key = identity(r.query,r.locale)
        return <li key={key}><label><input type="checkbox" checked={selected.has(key)} onChange={e => {const next = new Set(selected); if (e.target.checked) next.add(key); else next.delete(key); setSelected(next)}}/> {r.query} {r.intent && '· ' + r.intent}</label></li>
      })}</ul>
      {!fits && <p role="alert">Select fewer rows to stay within 200 targets per page.</p>}
      <button type="button" className="workspace-button" disabled={!picked.length || !fits} onClick={() => onReview([...targets, ...picked])}>Review {picked.length} selected</button>
    </>}
    <button type="button" className="workspace-button" onClick={onCancel}>Cancel import</button>
  </section>
}

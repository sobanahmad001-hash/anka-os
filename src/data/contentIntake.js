const norm = value => String(value ?? '').trim().toLowerCase()

export function matchDestination(label, cards) {
  const matches = cards.filter(card => [card.title,card.path,card.url].some(value => value && norm(value) === norm(label)))
  return matches.length === 1 ? matches[0].key : ''
}

export function documentSections(text, name, cards) {
  const sections = []
  let title = name.replace(/\.[^.]+$/, ''), lines = []
  function finish() {
    const body = lines.join('\n')
    if (body.trim()) sections.push({title,body,kind:'copy',source:name, destination:matchDestination(title,cards)})
    lines = []
  }
  for (const line of text.split(/\r?\n/)) {
    const heading = /^(?:#\s+|(?:Page|Marketing asset):\s*)(.+)$/i.exec(line)
    if (heading || matchDestination(line,cards)) {
      finish()
      title = heading ? heading[1].trim() : line.trim()
      // The source heading is part of the supplied copy.
    }
    lines.push(line)
  }
  finish()
  return sections
}

export function sheetEntries(sheet, name, cards) {
  const [header,...rows] = sheet.rows
  if (!header) return []
  const headers = header.cells.map(norm)
  const column = (...names) => headers.findIndex(h => names.includes(h))
  const destination = column('page','destination','url','path','asset','page url','page title')
  const copy = column('copy','content','body','caption','script')
  const keyword = column('keyword','query','term')
  if (destination < 0 || (copy < 0 && keyword < 0)) throw Error(`${sheet.name} needs a Page or Asset column and a Copy or Keyword column.`)
  return rows.flatMap(({cells,row}) => {
    const title = cells[destination]?.trim() || ''
    const base = {title,source:`${name} · ${sheet.name} · row ${row}`,destination:matchDestination(title,cards)}
    const entries = []
    if (cells[copy]?.trim()) entries.push({...base,kind:'copy',body:cells[copy]})
    if (cells[keyword]?.trim()) entries.push({...base,kind:'keyword',body:cells[keyword].trim(),intent:cells[column('intent','search intent')]||'',locale:cells[column('locale','language')]||'',role:norm(cells[column('role')])||'supporting'})
    if (!entries.length) throw Error(`No copy or keyword on ${sheet.name} row ${row}. Check the source before importing.`)
    return entries
  })
}

export function mergeTargets(page, entry) {
  const targets = page.mode === 'undecided'
    ? (page.sourceTargets||[]).map(t=>({query:t.source.term,intent:t.source.intent,locale:t.source.locale,role:t.role}))
    : page.targets || []
  const target = {query:entry.body.trim(),role:entry.role,intent:entry.intent.trim(),locale:entry.locale.trim()}
  if (!target.query || !target.intent || !target.locale || !['primary','supporting'].includes(target.role)) throw Error('Review the term, role, intent and locale.')
  const existing = targets.find(t=>norm(t.query)===norm(target.query) && norm(t.locale)===norm(target.locale))
  if (existing) {
    if (existing.role===target.role && existing.intent===target.intent) return null
    throw Error('This keyword has different saved settings. Review it in the page keyword editor.')
  }
  if (target.role==='primary' && targets.some(t=>t.role==='primary')) throw Error('The page already has a primary keyword. Review the role before saving.')
  return [...targets,target]
}

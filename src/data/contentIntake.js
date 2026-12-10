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
  if (copy < 0 && keyword < 0) throw Error(`${sheet.name} needs a Copy or Keyword column. Page and Asset columns are optional.`)
  return rows.flatMap(({cells,row}) => {
    const title = cells[destination]?.trim() || ''
    const base = {title,source:`${name} · ${sheet.name} · row ${row}`,destination:matchDestination(title,cards)}
    const entries = []
    if (cells[copy]?.trim()) entries.push({...base,kind:'copy',body:cells[copy]})
    if (cells[keyword]?.trim()) {
      const type=norm(cells[column('role','type')])
      const intent=cells[column('intent','search intent')]||''
      entries.push({...base,kind:'keyword',body:cells[keyword].trim(),intent:norm(intent)==='n/a'?'':intent,
        locale:cells[column('locale','language')]||'',role:type==='primary'?'primary':'supporting',
        volume:cells[column('volume','search volume')],difficulty:cells[column('difficulty','kd')]})
    }
    if (!entries.length) throw Error(`No copy or keyword on ${sheet.name} row ${row}. Check the source before importing.`)
    return entries
  })
}

export function structuredPages(blocks,name,cards) {
  if (!blocks.some(b=>b.text?.trim().toLowerCase()==='page settings')) return null
  const entries=[]
  let section, mode, pendingHeading=''
  for (let i=0;i<blocks.length;i++) {
    const block=blocks[i], line=block.text?.trim()||''
    if(line && blocks[i+1]?.text?.trim().toLowerCase()==='page settings') {pendingHeading=line;continue}
    if(norm(line)==='page settings') {
      const label=pendingHeading.split(':').at(-1).trim().replace(/\s+(content|page)$/i,'')
      section={title:label,copy:[],settings:[],keywords:[]}
      entries.push(section);mode='settings';pendingHeading='';continue
    }
    if(!section)continue
    if(norm(line)==='page copy'){mode='copy';continue}
    if(norm(line)==='keywords used'){mode='keywords';continue}
    if(block.rows) {
      const rows=block.rows.map((cells,index)=>({cells,row:index+1}))
      if(rows[0]?.cells.some(cell=>norm(cell)==='keyword'))section.keywords.push(...sheetEntries({rows,name:'Keyword table'},name,cards))
      else section.copy.push(...block.rows.map(row=>row.join('\t')))
    } else if(mode==='settings' && /^(page title|meta description):/i.test(line)) {
      section.settings.push(block.text)
      if(!section.title && /^page title:/i.test(line))section.title=line.replace(/^page title:\s*/i,'').split('|')[0].trim()
    } else if(mode==='copy' || (mode==='settings' && line)) {
      mode='copy';section.copy.push(block.text||'')
    }
  }
  return entries.flatMap(s=>{
    const destination=matchDestination(s.title,cards)
    return [{title:s.title,kind:'copy',body:s.copy.join('\n').trim(),source:name,destination},
      ...(s.settings.length?[{title:s.title+' · Page settings',kind:'copy',body:s.settings.join('\n'),source:name,destination}]:[]),
      ...s.keywords.map(k=>({...k,title:s.title,destination}))]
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

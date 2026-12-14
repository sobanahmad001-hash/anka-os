const trimPath = path => path.replace(/\/+$/, '') || '/'

export function selectSeoPost(page, inventory, origin) {
  const url = new URL(page.url)
  if (url.origin !== origin || url.search || url.hash || url.username || url.password) {
    throw Error('Page URL must exactly match the connected WordPress site.')
  }
  const matches = inventory.posts.filter(post => post.post_type === 'page' && post.post_status === 'publish'
    && post.path === trimPath(url.pathname))
  if (matches.length !== 1) throw Error('A single published WordPress page at this address is required.')
  const post = matches[0]
  if (post.managed_page_id && ![page.page, page.sourcePage].includes(post.managed_page_id)) {
    throw Error('This WordPress page belongs to a different Anka page.')
  }
  return post
}

const decode = value => String(value).replace(/&(amp|lt|gt|quot|apos|#39|#(\d+)|#x([a-f0-9]+));/gi, (_, key, dec, hex) => {
  if (dec || hex) {
    const point = parseInt(dec || hex, dec ? 10 : 16)
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ''
  }
  return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'","#39":"'"}[key.toLowerCase()]
})
const tokens = word => String(word ?? '').replace(/\s+/g,' ').trim()
const canonicalLink = v => String(v || '').replace(/\/$/,'')
function attr(tag, name) {
  const m = new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i').exec(tag)
  return m ? decode(m[1] ?? m[2] ?? m[3]) : ''
}
export function readSeoMarkup(html) {
  const source = html.replace(/<!--[\s\S]*?(?:-->|$)/g,'')
  const graph = []
  for (const m of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (attr(m[1],'type').toLowerCase() !== 'application/ld+json') continue
    try {
      const nodes = JSON.parse(m[2])
      graph.push(...[nodes].flat().flatMap(n=>n?.['@graph'] ?? n).filter(n=>n && typeof n === 'object'))
    } catch { /* Independently malformed markup remains visible in the page audit. */ }
  }
  const page = source.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
  const navs = [...page.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav\s*>/gi)].filter(m=>/\bdata-anka-breadcrumbs\b/i.test(m[1]))
  const trail = navs.length === 1 ? [...navs[0][2].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)]
    .map(m=>({url:attr(m[1],'href'),name:tokens(decode(m[2].replace(/<[^>]+>/g,'')))})) : []
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(page)?.[1] || ''
  const descriptions = [...head.matchAll(/<meta\b[^>]*>/gi)].filter(m=>attr(m[0],'name').toLowerCase()==='description')
  const canonicals = [...head.matchAll(/<link\b[^>]*>/gi)].filter(m=>attr(m[0],'rel').toLowerCase().split(/\s+/).includes('canonical'))
  return {graph,trail,counts:{title:[...head.matchAll(/<title\b/gi)].length,description:descriptions.length,canonical:canonicals.length}}
}

export function reviewSeoObservation(pageUrl, fields, observed, markup, expectedTrail = []) {
  if (observed.state !== 'observed' || observed.status !== 200 || !observed.finalUrl ||
      new URL(observed.finalUrl).origin !== new URL(pageUrl).origin ||
      trimPath(new URL(observed.finalUrl).pathname) !== trimPath(new URL(pageUrl).pathname)) {
    return {state:'unavailable', mismatches:[]}
  }
  const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim()
  const mismatches = ['title','description','canonical'].filter(key => fields[key] !== null &&
    (normalize(fields[key]) !== normalize(observed[key]) || markup?.counts?.[key] !== 1))
  const directives = [...(observed.robots || []).map(tag => tag.value), observed.robotsHeader || '']
    .join(',').toLowerCase().split(/[,\s:]+/)
  const blocked = directives.includes('noindex') || directives.includes('none')
  if (fields.indexing && (fields.indexing === 'noindex') !== blocked) mismatches.push('indexing')
  const graph = markup?.graph || []
  const hasType = (node,type) => [node['@type']].flat().includes(type)
  if (fields.schema && !graph.some(n=>hasType(n,fields.schema) &&
      canonicalLink(String(n.url || n['@id']).split('#')[0]) === canonicalLink(fields.canonical || observed.finalUrl))) mismatches.push('schema')
  if (fields.breadcrumbs) {
    const schemas = graph.filter(n=>hasType(n,'BreadcrumbList'))
    const same = (a,b) => a && b && a.length === b.length && a.every((step,i)=>
      tokens(step.name) === tokens(b[i].name) && canonicalLink(step.url) === canonicalLink(b[i].url))
    const elements = schemas.length === 1 ? schemas[0].itemListElement : []
    const schemaTrail = Array.isArray(elements) ? elements.map((v,i)=>({name:v.position===i+1?v.name:'',url:v.item?.['@id'] || v.item})) : []
    if (expectedTrail.length < 2 || !same(markup?.trail,expectedTrail) || !same(schemaTrail,expectedTrail)) mismatches.push('breadcrumbs')
  }
  const explicit = Object.values(fields).some(value => value !== null)
  return {state:mismatches.length ? 'different' : explicit ? 'verified' : 'inherited', mismatches}
}

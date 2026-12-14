// Inspect only same-site sitemap files. A partial traversal cannot establish absence.
export async function inspectPageSitemap(address, {pin,read}, now = Date.now) {
  const page = new URL(address), origin = page.origin
  const checked = new Set(), queue = new Set()
  const matches = raw => { try {return new URL(raw).href === page.href} catch {return false} }
  const deadline = now() + 10000
  let partial = false, maps = 0
  const blocks = []
  function add(raw) {
    try {
      const url = new URL(raw,origin)
      if (url.origin !== origin || url.search || url.hash || url.username || url.password ||
          !/^\/[a-zA-Z0-9._/-]+\.xml$/i.test(url.pathname)) {partial = true;return}
      if (queue.size < 40 && !checked.has(url.href)) queue.add(url.href)
      else if (!checked.has(url.href)) partial = true
    } catch { partial = true }
  }
  try {
    const ip = await pin(page.hostname)
    const fetch = async url => {
      const remaining = deadline - now()
      if (remaining <= 0) throw Error('Sitemap time limit')
      return read(new URL(url),ip,Math.min(3000,remaining))
    }
    const robots = await fetch(origin+'/robots.txt')
    if (![200,404,410].includes(robots.status)) return {state:'unavailable',checked:0}
    if (robots.status === 200) {
      let included = false, rules = false
      for (const line of robots.text.split(/\r?\n/)) {
        const m = line.replace(/#.*/,'').match(/^\s*([\w-]+):\s*(.*?)\s*$/)
        if (!m) continue
        const key = m[1].toLowerCase(), value = m[2]
        if (key === 'sitemap') add(value)
        if (key === 'user-agent') {if (rules) included=false;rules=false;included ||= ['*','ankawebsiteinventory'].includes(value.toLowerCase())}
        if (key === 'disallow' || key === 'allow') rules = true
        if (key === 'disallow' && included && value) blocks.push(value.split(/[*$]/)[0])
      }
    }
    if (!queue.size) for (const path of ['/wp-sitemap.xml','/sitemap_index.xml','/sitemap.xml']) add(origin+path)
    while (queue.size && checked.size < 8 && now() < deadline) {
      const url = queue.values().next().value
      queue.delete(url);checked.add(url)
      if (blocks.some(prefix=>new URL(url).pathname.startsWith(prefix))) {partial=true;continue}
      const response = await fetch(url)
      if ([404,410].includes(response.status)) continue
      if ([301,302,303,307,308].includes(response.status) && response.location) {add(new URL(response.location,url).href);continue}
      if (response.status !== 200) {partial=true;continue}
      const xml = response.text.replace(/<!--[\s\S]*?(?:-->|$)/g,'')
      const isIndex = /<sitemapindex\b/i.test(xml)
      if (!isIndex && !/<urlset\b/i.test(xml)) {partial=true;continue}
      maps++
      const locs = [...xml.matchAll(/<loc\b[^>]*>\s*(.*?)\s*<\/loc>/gis)].map(m=>m[1].replace(/&amp;/g,'&').trim())
      if (!isIndex && locs.some(matches)) return {state:'listed',checked:maps,source:url}
      if (isIndex) locs.forEach(add)
    }
    return {state:partial || queue.size ? 'partial' : maps ? 'not_listed' : 'unavailable',checked:maps}
  } catch {return {state:maps ? 'partial' : 'unavailable',checked:maps}}
}

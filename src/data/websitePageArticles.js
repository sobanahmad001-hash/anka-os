export function articleUrl(input) {
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2000) return null
    return url.href
  } catch {
    return null
  }
}

// Earlier briefs can explicitly identify an article. Generic card links have no stored article type.
export function pageArticleLinks(brief = '') {
  const marker = 'Related article: '
  return [...new Set((brief || '').split(/\r?\n/).filter(line => line.startsWith(marker))
    .map(line => articleUrl(line.slice(marker.length))).filter(Boolean))]
}

export const SCHEMA_REVIEW_PREFIX = 'Schema review v1: '
export function isHomePage(page) {
  try { return new URL(page.url).pathname === '/' } catch { return page.path === '/' }
}
export function evaluateSchemaReview(page, evidence) {
  const pending = message => ({status:'pending',message})
  if (!evidence || evidence.url !== page.url) return pending('Schema and breadcrumb checks have not been verified for this URL.')
  if (evidence.pageRevision!==undefined&&evidence.pageRevision!==page.revision) return pending('Page changed after this schema review; recheck required.');
  if (!evidence.checkedAt || !Number.isFinite(Date.parse(evidence.checkedAt)) || !String(evidence.evidenceUrl||'').startsWith('https://')) return pending('Record the observation date and validation evidence.')
  if (evidence.result === 'failed') return {status:'failed',message:'Validation failed. Review the recorded findings.'}
  if (evidence.result !== 'passed') return pending('Validation is pending.')
  if (isHomePage(page)) {
    if (evidence.organization !== true) return pending('Verify homepage Organization markup against approved business details.')
  } else {
    if (evidence.visible !== true) return pending('Verify the visible, accessible breadcrumb.')
    const expected=evidence.hierarchy,actual=evidence.breadcrumbs
    if (!Array.isArray(expected)||expected.length<2||!Array.isArray(actual)) return pending('Record the real page hierarchy and BreadcrumbList items.')
    const valid=expected.every(item=>item&&typeof item.name==='string'&&item.name.trim()&&/^https:\/\//.test(item.url))
    if(!valid||expected.at(-1).url!==page.url) return {status:'failed',message:'The hierarchy must end at this page’s canonical URL.'}
    if(actual.length!==expected.length||actual.some((item,i)=>!item||item.position!==i+1||item.name!==expected[i].name||item.url!==expected[i].url)) return {status:'failed',message:'BreadcrumbList names, canonical URLs and order must match the visible hierarchy.'}
  }
  return {status:'passed',message:'Recorded schema and breadcrumb validation passed.'}
}
export function latestSchemaReview(page) {
  const lines=String(page.brief||'').split(/\r?\n/).filter(line=>line.startsWith(SCHEMA_REVIEW_PREFIX))
  if(!lines.length)return evaluateSchemaReview(page,null)
  try {return evaluateSchemaReview(page,JSON.parse(lines.at(-1).slice(SCHEMA_REVIEW_PREFIX.length)))} catch{return {status:'pending',message:'The latest schema review is unreadable; record new validation evidence.'}}
}

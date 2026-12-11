const aspects=['tracking','onpage','technical']
const labels={tracking:'Tracking',onpage:'On-page SEO',technical:'Technical SEO'}
const technical=new Set(['setup_marketing_technical_seo_audit','setup_marketing_seo_issue_prioritization','setup_marketing_seo_implementation_verification'])
const onpage=new Set(['setup_marketing_on_page_seo_audit','setup_marketing_page_seo_optimization','setup_marketing_internal_linking','setup_marketing_local_page_optimization'])
export const workAspect=work=>technical.has(work.service)?'technical':onpage.has(work.service)?'onpage':null
export function healthWorkStatus(work){
 if(work.review_state==='verified'&&work.evidence&&work.verified_date)return 'Verified'
 return ({not_started:'To do',todo:'To do',in_progress:'In progress',blocked:'Blocked',in_review:'Ready for review',review:'Ready for review',done:'Ready for review',cancelled:'Cancelled'})[work.status]||'Status unknown'
}
const old=(date,days,now)=>!date||!Number.isFinite(Date.parse(date))||Date.parse(date)>now||now-Date.parse(date)>days*86400000
export function summarizePageHealth(row,now=Date.now()){
 const groups=Object.fromEntries(aspects.map(a=>[a,{key:a,label:labels[a],checks:[],work:[],lastChecked:null,stale:false}]))
 const add=(aspect,label,state,detail,severity='warning')=>groups[aspect].checks.push({label,state,detail,severity:state==='issue'?severity:null})
 const tracking=row.tracking||{}
 add('tracking','Search Console page totals',tracking.pageObserved?'checked':'unknown',tracking.pageObserved?'Exact page totals imported':'No page totals in the current authorized snapshot')
 groups.tracking.lastChecked=tracking.synced
 groups.tracking.dataThrough=tracking.through
 groups.tracking.stale=!!tracking.synced&&(old(tracking.synced,2,now)||old(tracking.through,5,now))
 const source=row.source,meta=source?.meta
 const sourceMatches=!!row.url&&!!meta&&source?.url===row.url&&meta.url===row.url
 for(const [key,label] of [['title','Title'],['description','Meta description'],['h1','H1']]){
  add('onpage',label,sourceMatches&&Object.hasOwn(meta,key)?meta[key]?.trim()?'checked':'issue':'unknown',sourceMatches?source.observedAt?'Page observed '+source.observedAt:'Stored discovery metadata; current observation time is unrecorded':'No matching page observation')
 }
 const scan=sourceMatches&&meta.analysis
 if(row.audit?.state&&row.audit.state!=='observed')add('onpage','Live page','issue','Read failed · '+row.audit.state+'. Check the URL and crawl permissions before retrying.')
 if(scan){
  const test=(label,ok,detail,tip,area='onpage')=>add(area,label,ok?'checked':'issue',ok?detail:detail+' · '+tip)
  const targets=(row.targets||[]).filter(t=>t.query)
  const text=[meta.title,meta.h1,meta.description,meta.content].join(' ').toLowerCase().replace(/\s+/g,' ')
  const primary=targets.filter(t=>t.role==='primary')
  const missing=primary.filter(t=>!text.includes(t.query.toLowerCase().trim()))
  if(!primary.length)add('onpage','Primary keyword','unknown','Add a primary keyword in Keywords to check coverage.')
  else if(meta.contentTruncated&&missing.length)add('onpage','Primary keyword','unknown','Only part of the page was captured. Review the full copy.')
  else test('Primary keyword coverage',!missing.length,missing.length?'No exact match for '+missing.map(t=>t.query).join(', '):'Primary phrases found','Review natural alternatives and intent before changing copy.')
  test('Content and intent signals',scan.words>0,scan.words+' words in the main page text','Check that the main copy is available without scripts.')
  test('Heading structure',scan.h1s===1&&!scan.skipped,scan.h1s+' H1 · '+scan.skipped+' skipped heading levels','Use one clear page heading and nest sections in order.')
  test('Internal links',scan.internal>0,scan.internal+' links to other pages in the main content','Link to a relevant service or next step.')
  test('Link markup',!scan.invalidLinks&&!scan.unnamed,scan.external+' external · '+scan.invalidLinks+' invalid or placeholder · '+scan.unnamed+' without a detected label','Check link destinations and accessible names.')
  test('Image descriptions',!scan.missing,scan.images+' images · '+scan.missing+' missing alt · '+scan.empty+' empty alt','Describe meaningful images and use empty alt for decoration.')
  test('FAQs',!scan.faqSchema||scan.faq,scan.faq?'Possible FAQ or expandable answers found':'No FAQ section detected','Confirm visible questions match the FAQ markup.')
  test('Mobile viewport',scan.viewport,scan.viewport?'Viewport declared':'No viewport declaration','Set a responsive viewport.','technical')
  test('JSON-LD syntax',!scan.invalid,scan.schemas+' typed blocks · '+scan.invalid+' malformed or untyped','Repair structured data and validate the applicable schema.','technical')
  if(!scan.schemas&&!scan.invalid)add('technical','Structured data applicability','unknown','No JSON-LD found. Review whether a supported type applies.')
  if(!scan.breadcrumb&&new URL(row.url).pathname!=='/')add('technical','Breadcrumbs','unknown','No BreadcrumbList detected. Check whether this page needs a trail.')
 }else for(const label of ['Content and intent relevance','Internal-link quality','Image descriptions'])add('onpage',label,'unknown','Run SEO audit for the current URL.')
 add('technical','HTTP response',sourceMatches&&Number.isInteger(meta.status)?meta.status===200?'checked':'issue':'unknown',sourceMatches&&meta.status?'Stored HTTP '+meta.status:'No matching HTTP observation')
 add('technical','Canonical URL',sourceMatches&&Object.hasOwn(meta,'canonical')?meta.canonical===row.url?'checked':'issue':'unknown',sourceMatches?meta.canonical||'Canonical not recorded':'No matching canonical observation')
 add('technical','Redirect chain',sourceMatches&&Array.isArray(meta?.redirects)?meta.redirects.length?'issue':'checked':'unknown','Redirects require review against the intended URL')
 const directives=sourceMatches&&Array.isArray(meta?.robots)?meta.robots.map(r=>r.value).join(',')+','+(meta.robotsHeader||''):null
 add('technical','Noindex directives',directives===null?'unknown':/\b(noindex|none)\b/i.test(directives)?'issue':'checked','Observed HTML and HTTP directives; this does not certify Google indexing')
 if(row.observation?.state&&row.observation.state!=='observed')add('technical','Current page availability','issue',row.observation.state)
 const manual=row.manual,check=manual?.check,e=check?.evidence
 const changedAfterCheck=!!row.observation?.changedAt&&(!check?.checked_at||Date.parse(row.observation.changedAt)>Date.parse(check.checked_at))
 for(const [key,label] of [['indexed','Indexing'],['schema_valid','Schema'],['mobile_score','Mobile performance'],['desktop_score','Desktop performance']]){
  const known=e?.[key]!==null&&e?.[key]!==undefined&&!manual.recheck_required&&!changedAfterCheck
  add('technical',label,known?e[key]===false?'issue':'checked':'unknown',known?'Manual evidence: '+e[key]:'No current exact-version evidence')
 }
 for(const finding of e?.findings||[])add(finding.category==='content'?'onpage':'technical',finding.description,'issue',finding.evidence,finding.severity)
 for(const a of ['onpage','technical']){
  const manualRelevant=a==='technical'?!!e&&Object.entries(e).some(([key,value])=>['indexed','schema_valid','mobile_score','desktop_score'].includes(key)&&value!==null)||(e?.findings||[]).some(f=>f.category!=='content'):(e?.findings||[]).some(f=>f.category==='content')
  groups[a].lastChecked=source?.observedAt||(manualRelevant?check?.checked_at:null)
  // Discovery currently retains scan-start time, not each response's observation time.
  groups[a].stale=!!source&&old(source.observedAt,2,now)||!!manual?.recheck_required||!!check&&old(check.checked_at,7,now)||!!row.observation?.changedAt&&(!check?.checked_at||Date.parse(row.observation.changedAt)>Date.parse(check.checked_at))
 }
 for(const work of row.work||[]){const a=workAspect(work);if(a)groups[a].work.push({...work,state:healthWorkStatus(work)})}
 return {aspects:aspects.map(a=>{
  const group=groups[a],issues=group.checks.filter(c=>c.state==='issue').length,unknown=group.checks.filter(c=>c.state==='unknown').length
  const severity=group.checks.some(c=>c.severity==='critical')?'critical':group.checks.some(c=>c.severity==='warning')?'warning':issues?'info':null
  return {...group,issues,unknown,severity,status:issues?'Needs attention':unknown?(group.checks.some(c=>c.state==='checked')?'Partially checked':'Not checked'):group.stale?'Stale':'Checked'}
 }),unclassifiedWork:(row.work||[]).filter(w=>!workAspect(w)).map(w=>({...w,state:healthWorkStatus(w)}))}
}

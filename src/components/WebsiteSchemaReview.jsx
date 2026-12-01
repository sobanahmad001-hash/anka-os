import {useState} from 'react'
import {SCHEMA_REVIEW_PREFIX,evaluateSchemaReview,isHomePage,latestSchemaReview} from '../data/websiteSchemaReview.js'
import {supabase} from '../lib/supabase.js'

export default function WebsiteSchemaReview({project,page,onSaved}) {
  const [result,setResult]=useState('pending'),[checkedAt,setCheckedAt]=useState(''),[evidenceUrl,setEvidenceUrl]=useState('')
  const [confirmed,setConfirmed]=useState(false),[hierarchy,setHierarchy]=useState(''),[breadcrumbs,setBreadcrumbs]=useState(''),[notes,setNotes]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const home=isHomePage(page),current=latestSchemaReview(page)
  async function save() {
    setBusy(true);setError('')
    try {
      const evidence={pageRevision:page.revision+1,url:page.url,result,checkedAt,evidenceUrl,notes,organization:home&&confirmed,visible:!home&&confirmed,
        hierarchy:hierarchy.trim()?JSON.parse(hierarchy):[],breadcrumbs:breadcrumbs.trim()?JSON.parse(breadcrumbs):[]}
      const outcome=evaluateSchemaReview({...page,revision:page.revision+1},evidence)
      if(result==='passed'&&outcome.status!=='passed')throw Error(outcome.message)
      if(!notes.trim())throw Error('Record validation findings or the reason validation is pending.')
      const brief=[page.brief,SCHEMA_REVIEW_PREFIX+JSON.stringify(evidence)].filter(Boolean).join('\n')
      if(brief.length>6000)throw Error('The page brief has insufficient space for another review. Preserve the history and shorten the new evidence.')
      const {error}=await supabase.rpc('save_website_manual_page',{p_org:project.organization_id,p_project:project.id,p_id:page.id,p_source:page.sourceId||null,p_revision:page.revision,p_page:{...page,brief}})
      if(error)throw error
      onSaved()
    } catch(e) {setError(e.message)} finally {setBusy(false)}
  }
  return <section aria-label="Breadcrumb and schema review">
    <h4>Breadcrumb and schema validation</h4>
    <p>{current.status} · {current.message}</p>
    <p>{home?'Home requires Organization markup verified against approved business details. Breadcrumbs are exempt.':'Confirm the real page hierarchy, visible accessible breadcrumbs and matching BreadcrumbList names, canonical URLs and order.'}</p>
    <fieldset disabled={busy}>
      <label>Validation outcome <select value={result} onChange={e=>setResult(e.target.value)}><option value="pending">Pending</option><option value="failed">Failed</option><option value="passed">Passed</option></select></label>
      <label>Observed at <input type="datetime-local" value={checkedAt} onChange={e=>setCheckedAt(e.target.value)}/></label>
      <label>Validation evidence URL <input type="url" value={evidenceUrl} onChange={e=>setEvidenceUrl(e.target.value)}/></label>
      <p>Record the Google Rich Results Test result or other validation evidence, including errors and unsupported schema types, in the findings.</p>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{home?'Organization details verified':'Visible accessible breadcrumb verified'}</label>
      {!home&&<><label>Visible hierarchy as JSON <textarea value={hierarchy} onChange={e=>setHierarchy(e.target.value)} placeholder='[{"name":"Home","url":"https://example.com/"},{"name":"Services","url":"https://example.com/services/"}]'/></label>
      <label>BreadcrumbList items as JSON <textarea value={breadcrumbs} onChange={e=>setBreadcrumbs(e.target.value)} placeholder='[{"position":1,"name":"Home","url":"https://example.com/"},{"position":2,"name":"Services","url":"https://example.com/services/"}]'/></label></>}
      <label>Validation findings <textarea value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      <button type="button" onClick={save}>Record schema review</button>
    </fieldset>{error&&<p role="alert">{error}</p>}
  </section>
}

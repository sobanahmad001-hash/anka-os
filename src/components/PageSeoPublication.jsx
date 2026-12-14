import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase.js'

const labels = {title:'Search title', description:'Meta description', canonical:'Canonical URL', indexing:'Search engine indexing',
  schema:'Page schema', breadcrumbs:'Breadcrumbs'}
const empty = {title:'', description:'', canonical:'', indexing:'', schema:'', breadcrumbs:''}
const formValues = fields => Object.fromEntries(Object.keys(empty).map(key => [key, fields?.[key] || '']))
const requestFields = fields => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim() || null]))
const fieldClass = 'workspace-input block w-full'

export default function PageSeoPublication({project, page, client = supabase}) {
  const [record,setRecord] = useState(null)
  const [fields,setFields] = useState(empty)
  const [targetId,setTargetId] = useState('')
  const [review,setReview] = useState(null)
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [error,setError] = useState('')
  const [refresh,setRefresh] = useState(0)
  const [unknown,setUnknown] = useState(false)
  const mounted = useRef(null)
  const flight = useRef(false)
  const scope = {p_org:project.organization_id,p_project:project.id,p_page:page.id}
  const dirty = Object.keys(fields).some(key => fields[key] !== (record?.draft?.fields?.[key] || ''))
  const version = record?.draft
  const target = record?.targets?.find(candidate => candidate.id === targetId)
  const current = version && version.url === page.url

  useEffect(() => {
    const controller = new AbortController()
    mounted.current = controller
    flight.current = false
    setRecord(null); setReview(null); setMessage(''); setBusy(false); setError(''); setUnknown(false)
    client.rpc('website_page_seo_changes',{p_org:project.organization_id,p_project:project.id,p_page:page.id})
      .then(({data,error}) => {
        if (controller.signal.aborted) return
        if (error || data?.page !== page.id || data.url !== page.url) {
          setError('Page SEO settings could not be loaded. Reopen this page or try again.')
          return
        }
        setRecord(data); setFields(formValues(data.draft?.fields))
        setTargetId(data.targets.length === 1 ? data.targets[0].id : '')
      }, () => { if (!controller.signal.aborted) setError('Page SEO settings could not be loaded.') })
    return () => controller.abort()
  }, [client, project.organization_id, project.id, page.id, page.url, refresh])

  async function run(fn) {
    if (flight.current) return
    const signal = mounted.current.signal
    flight.current = true; setBusy(true); setMessage(''); setError('')
    try { await fn(signal) }
    catch (problem) { if (!signal.aborted) setError(problem.message || 'This action could not finish.') }
    finally { if (!signal.aborted) { flight.current = false; setBusy(false) } }
  }
  function save(e) {
    e.preventDefault()
    run(async signal => {
      const result = await client.rpc('save_website_page_seo_change',{...scope,p_url:page.url,p_id:crypto.randomUUID(),
        p_previous:version?.id || null,p_fields:requestFields(fields)})
      if (result.error) throw Error(result.error.code === '40001' ? 'Another editor saved a version. Reload the page before saving.' : 'SEO changes could not be saved. Check the fields and your project access.')
      if (signal.aborted) return
      const data = result.data
      if (data?.page !== page.id || data.url !== page.url || !data.draft?.id) throw Error('Reopen this page to check the saved version.')
      setRecord(data); setFields(formValues(data.draft.fields)); setReview(null); setUnknown(false)
      setMessage('SEO version '+data.draft.version+' saved in Anka.')
    })
  }
  function wp(action) {
    run(async signal => {
      if (!target || !current || dirty) throw Error('Save the current edits and select the destination.')
      const body = {action:'seo-'+action,organization_id:project.organization_id,project_id:project.id,
        engagement_id:target.engagement,target_id:target.id,page_id:page.id,version_id:version.id}
      if (action === 'publish') {
        body.confirmed = true; body.fingerprint = review.fingerprint
        setUnknown(true)
      }
      const {data,error} = await client.functions.invoke('website-publication',{body,signal})
      if (signal.aborted) return
      if (error || data?.error) {
        let detail = data?.error
        if (error?.context?.clone) try { detail = (await error.context.clone().json())?.error } catch { /* transport unavailable */ }
        if (action === 'publish') throw Error('Publication outcome is unconfirmed. Check WordPress before continuing.')
        throw Error(detail || 'WordPress could not confirm this page. Check the project publication connection and receiver.')
      }
      const next = data?.data
      if (next?.page !== page.id || next.versionId !== version.id || next.url !== page.url) throw Error('The response belongs to a different page or version.')
      setReview(next); setUnknown(false)
      if (action === 'verify' && !next.applied) setMessage('WordPress does not currently report this saved version.')
    })
  }
  const change = (key,value) => {setFields(old=>({...old,[key]:value})); setReview(null); setMessage('')}
  return <section className="workspace-card space-y-3 p-3" aria-label="Page SEO changes">
    <h4>Page SEO changes</h4>
    {error && <p role="alert">{error}</p>}
    {!record && (error ? <button type="button" onClick={()=>setRefresh(n=>n+1)}>Retry loading SEO settings</button> : <p>Loading saved SEO settings…</p>)}
    {record && <>
      <p>{version ? 'Saved in Anka · version '+version.version : 'Use the site defaults or enter an override for this page.'}</p>
      {version && !current && <p>The page URL changed. Save a new version for {page.url}.</p>}
      <form onSubmit={save}><fieldset disabled={busy || !record.canEdit} className="space-y-2">
        <label className="block">Search title<input className={fieldClass} value={fields.title} maxLength={240} placeholder="Use site default" onChange={e=>change('title',e.target.value)}/></label>
        <label className="block">Meta description<textarea className={fieldClass} value={fields.description} maxLength={600} placeholder="Use site default" onChange={e=>change('description',e.target.value)}/></label>
        <label className="block">Canonical URL<input type="url" pattern="https://.+" className={fieldClass} value={fields.canonical} maxLength={2048} placeholder="Use site default" onChange={e=>change('canonical',e.target.value)}/></label>
        <label className="block">Search engine indexing<select className={fieldClass} value={fields.indexing} onChange={e=>change('indexing',e.target.value)}>
          <option value="">Use site default</option><option value="index">Allow indexing</option><option value="noindex">Exclude from indexing</option>
        </select></label>
        <label className="block">Page schema<select className={fieldClass} value={fields.schema} onChange={e=>change('schema',e.target.value)}>
          <option value="">Use site default</option><option value="WebPage">Web page</option><option value="AboutPage">About page</option><option value="ContactPage">Contact page</option>
        </select></label>
        {page.path!=='/' && <label className="block">Breadcrumbs<select className={fieldClass} value={fields.breadcrumbs} onChange={e=>change('breadcrumbs',e.target.value)}>
          <option value="">Use site default</option><option value="hierarchy">Show WordPress parent pages and matching schema</option>
        </select></label>}
        {record.canEdit && <button className="workspace-button" type="submit" disabled={!dirty && (!version || current)}>Save SEO changes</button>}
      </fieldset></form>
      {record.targets.length === 0 ? <a className="workspace-button" href="?tab=website-work&websiteView=connectors&pipelineService=website&workView=pipeline">Check WordPress publication connection</a> : <>
        {record.targets.length>1 && <label>WordPress destination<select value={targetId} disabled={busy} onChange={e=>{setTargetId(e.target.value);setReview(null);setUnknown(false)}}>
          <option value="">Choose a connection</option>{record.targets.map(t=><option key={t.id} value={t.id}>{t.url} · {t.id.slice(0,8)}</option>)}</select></label>}
        {target && current && !dirty && <button type="button" className="workspace-button" disabled={busy} onClick={()=>wp(unknown || review?.applied ? 'verify' : 'review')}>
          {unknown || review?.applied ? 'Check WordPress and live page' : 'Review WordPress changes'}
        </button>}
      </>}
      {review && !dirty && <>
        <p>WordPress page {review.postId} · {review.provider} · {review.url}</p>
        {version.fields.breadcrumbs && <p>Breadcrumb trail: {review.trail?.map(step=>step.name).join(' → ') || 'WordPress has no published parent trail for this page.'}</p>}
        {review.applied ? <p>Saved in WordPress · version {version.version}</p> : <>
          <dl>{Object.keys(labels).filter(key=>version.fields[key] !== review.currentFields[key]).map(key=><div key={key}><dt>{labels[key]}</dt><dd>{review.currentFields[key] || 'Site default'} → {version.fields[key] || 'Site default'}</dd></div>)}</dl>
          <button className="workspace-button" type="button" disabled={busy || unknown} onClick={()=>wp('publish')}>Approve and publish SEO version {version.version}</button>
        </>}
        {review.verification && <p role="status">{({
          verified:'Verified on the live page',different:'Live fields differ: '+review.verification.mismatches.map(key=>labels[key]).join(', '),
          unavailable:'Live verification unavailable',inherited:'WordPress is using inherited SEO values'
        })[review.verification.state]} · {review.verification.checkedAt}</p>}
      </>}
      {message && <p role="status">{message}</p>}
    </>}
  </section>
}

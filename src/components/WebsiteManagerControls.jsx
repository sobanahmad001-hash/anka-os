import {useState,useRef} from 'react'
import {supabase} from '../lib/supabase.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {inspectStaging,releaseReview} from '../data/websiteRender.js'

const btn='workspace-button'
export function RenderedCheck({state,onChange,report}){
  const [error,fail]=useState('')
  const [width,choose]=useState(390)
  const [loading,spin]=useState(false)
  async function inspect(file){
    spin(true);fail('');onChange(null)
    try{onChange(await inspectStaging(file,state))}
    catch(e){fail(e.message)}finally{spin(false)}
  }
  return <div className="space-y-2">
    <label className="block">Inspect the reopened private draft
      <input disabled={loading} type="file" accept=".html,.htm,text/html" className="block max-w-full" onChange={e=>inspect(e.target.files?.[0])}/>
    </label>
    <p>Use a standalone HTML export with embedded styles. Anka compares visible main copy at 1440 and 390 px. External files, scripts and forms are disabled here. Check the actual private site separately.</p>
    {loading&&<p role="status">Inspecting both layouts…</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&<>
      <p>{report.preview.links} links · {report.preview.forms} forms · {report.preview.images} images · {report.preview.fonts.join(' / ')}</p>
      {[390,1440].map(n=><button type="button" key={n} className={btn} aria-pressed={n===width} onClick={()=>choose(n)}>{n} px</button>)}
      <div className="overflow-auto max-w-full" style={{maxHeight:'60vh'}}><iframe sandbox="" title="Offline staging layout" srcDoc={report.html}
        style={{width,maxWidth:'none',height:900,pointerEvents:'none'}}/></div>
      <details><summary>Extracted page copy</summary><p>{report.rendered}</p></details>
    </>}
  </div>
}

export default function WebsiteManagerControls({state:s,refresh}){
  const [inventory,store]=useState(null)
  const [replace,toggle]=useState(false)
  const [review,retain]=useState(null)
  const [seo,setSeo]=useState(null)
  const [pending,spin]=useState(false)
  const [notice,write]=useState('')
  const [error,fail]=useState('')
  const lock=useRef(false)
  const request=useRef(null)
  if(!s.granted||s.hold||s.client||!s.approved||!s.evidence?.authorize||!s.engagement_id)return null
  const signed=s.evidence.qa?.method==='signed_wordpress_draft'
  if(signed&&s.state==='release')return <a className={btn} href={pageWorkspacePath(s.project_id,s.page_id,'design')}>Open this page’s approved design and WordPress controls</a>
  if(signed&&!s.signed_seo_post)return <p>Refresh the publication receipt to verify live SEO for this page.</p>
  if(!signed&&!s.evidence.qa?.preview)return <p>Refresh staging evidence before using manager publishing.</p>
  const target={target_id:s.target}
  const version={...target,page_id:s.page_id,version_id:s.seo}
  const observation=s.observation
  async function send(action,fields={}){
    if(lock.current)return
    lock.current=true;spin(true);fail('');write('')
    try{
      const {data,error}=await supabase.functions.invoke('website-publication',{body:{action,organization_id:s.organization_id,
        project_id:s.project_id,engagement_id:s.engagement_id,sphere:{page:s.page_id,target:s.target,package:s.package},...fields}})
      if(error||!data?.data){
        const issue=await error?.context?.json?.().catch(()=>null)
        throw Error(issue?.error||'Response unavailable. Refresh checks and recover any original command before retrying.')
      }
      const value=data.data
      if(action==='inventory'){store(value);toggle(false);retain(null)}
      else if(action==='review'){retain(value);request.current=crypto.randomUUID()}
      else if(action==='seo-review')setSeo(value)
      else {write(value.status||value.verification?.state||'Check the original receipt.');refresh()}
    }catch(e){fail(e.message)}finally{lock.current=false;spin(false)}
  }
  return <fieldset disabled={pending} className="workspace-card p-3 space-y-3">
    <h4>WordPress · {s.destination}</h4>
    {s.state==='reconcile'&&s.recovery_request&&<button className={btn} type="button" onClick={()=>send('recover',{request_id:s.recovery_request})}>Check original command without resending</button>}
    {s.state==='release'&&<>
      <button className={btn} type="button" onClick={()=>send('inventory',target)}>Inspect exact destination</button>
      {inventory&&<>
        <p>Post #{inventory.post.post_id} · {inventory.post.path} · {inventory.post.post_status} · Revision {inventory.post.revision}</p>
        {!s.design_source&&!s.shared_hold&&<>
          <label className="block"><input type="checkbox" checked={replace} onChange={e=>{toggle(e.target.checked);retain(null)}}/> Replace the shared theme across all {inventory.affected.length} posts</label>
          {replace&&<ol className="max-h-48 overflow-auto">{inventory.affected.map(p=><li key={p.post_id}>{p.path} · Revision {p.revision}</li>)}</ol>}
        </>}
        <button className={btn} type="button" onClick={()=>{
          try{send('review',{...target,...releaseReview(s,inventory,replace),request_id:crypto.randomUUID()})}catch(e){fail(e.message)}
        }}>Review {replace?'page and site-wide theme':'page only'}</button>
      </>}
      {review&&<>
        <p>Reviewed at {new Date(review.reviewed_at).toLocaleString()} · Valid for 10 minutes.</p>
        <button className={btn} type="button" onClick={()=>{
          if(window.confirm('Publish to '+s.url+' and '+(replace?'replace the shared theme for all listed posts':'retain the current theme')+'? This changes the public site.'))
            send('publish',{review_id:review.review_id,review_sha256:review.review_sha256,request_id:request.current,confirmed:true})
        }}>Publish reviewed version</button>
      </>}
    </>}
    {['verification','verified'].includes(s.state)&&<>
      <button type="button" className={btn} onClick={()=>send('seo-review',version)}>Review live SEO</button>
      <button type="button" className={btn} onClick={()=>send('seo-verify',version)}>Verify SEO and page health</button>
      {seo&&<>
        <p>WordPress #{seo.postId} · Current title · {seo.currentFields.title||'Inherited'}<br/>Current description · {seo.currentFields.description||'Inherited'}</p>
        {!seo.applied&&<button type="button" className={btn} onClick={()=>{
          if(window.confirm('Publish the reviewed SEO v'+s.seo_number+' at '+s.url+'?'))send('seo-publish',{...version,fingerprint:seo.fingerprint,confirmed:true})
        }}>Publish approved SEO v{s.seo_number}</button>}
      </>}
      {observation&&<p>SEO v{s.seo_number} · {observation.state} · HTTP {observation.status||'unavailable'} · {observation.h1?'H1 found':'H1 not detected'} · {observation.redirects} redirects · {new Date(observation.at).toLocaleString()}
        {observation.mismatches?.length>0&&' · Check '+observation.mismatches.join(', ')}</p>}
    </>}
    {pending&&<p role="status">Checking the current page and destination…</p>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </fieldset>
}

import {deliverySource} from '../data/deliverySource.js'
import {BuildQueue} from './PrivateBuild.jsx'
import DraftReview from './DraftReview.jsx'
import SiteLibrary from './SiteLibrary.jsx'
import {nextStep} from '../data/draftReview.js'
import Artwork from './Artwork.jsx'
import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {matchPages} from '../../supabase/functions/_shared/sphereDesignIndex.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import ProjectFigma from './ProjectFigma.jsx'
import WordPressOwnerPairing from './WordPressOwnerPairing.jsx'
import WordPressConnectorDownload from './WordPressConnectorDownload.jsx'
import {SearchConsoleSettings} from './SearchConsole.jsx'
import './deliveryDesk.css'

const button='workspace-button'
const stamp=t=>t?new Date(t).toLocaleString():'Never'
const link=(file,id,version)=>'https://www.figma.com/design/'+file+'?node-id='+id.replace(':','-')+'&version-id='+encodeURIComponent(version)
function Brand({source,brand,save,projectId}){
 const {catalog,file_key,file_version}=source
 const options=catalog.frames.filter(f=>f.kind==='brand'&&!f.nested&&/^\d+:\d+$/.test(f.id))
 const sameFile=brand?.file_key===file_key&&brand?.source_revision===source.revision
 const changed=brand&&(!sameFile||!brand.current)
 const differences=changed&&sameFile&&brand.frame_hashes
  ?brand.frames.filter(id=>brand.frame_hashes[id]!==catalog.brand_hashes?.[id]):[]
 function approve(event){
  event.preventDefault()
  const fields=new FormData(event.currentTarget)
  save('brand',{guide:fields.get('guide'),frames:fields.getAll('frame'),previous:brand?.version||0})
 }
 return <details id={projectId?'brand-'+projectId:undefined} className="sd-section">
  <summary>Brand guidelines · {changed?'Review required':brand?'Approved v'+brand.version:'Awaiting approval'}</summary>
  {changed&&(!sameFile?<p>The connected Figma source changed. Check the brand frames again.</p>
   :differences.length?<ul>{differences.map(id=><li key={id}>
    {catalog.brand_hashes?.[id]?`${options.find(f=>f.id===id)?.name||id} changed`:`Frame ${id} is missing or could not be verified`}
    {' · '}<a target="_blank" rel="noreferrer" href={link(file_key,id,brand.file_version)}>View approved version</a>
   </li>)}</ul>:<p>Sphere could not verify the previously approved frames. Refresh Figma or review the sources again.</p>)}
  {sameFile&&<p className="whitespace-pre-wrap"><strong>{changed?'Previously approved':'Approved'} guidance · v{brand.version}</strong><br/>{brand.guide}</p>}
  <p>Detected fonts · {catalog.fonts.join(', ')||'None detected'}</p>
  <div className="sd-line">{catalog.colors.map(c=><span key={c}><i style={{backgroundColor:c}}/>{c}</span>)}</div>
  <details><summary>Text from brand frames</summary>{catalog.notes.map((n,i)=><p key={i}>{n}</p>)}</details>
  <form onSubmit={approve}>
   <p>Select the governing sources. Check fonts and colours against the original before approving.</p>
   {options.map(f=><div key={f.id} className="sd-line"><label><input type="checkbox" name="frame" value={f.id} defaultChecked={sameFile&&brand.frames.includes(f.id)}/> {f.name}</label>
   <a target="_blank" rel="noreferrer" href={link(file_key,f.id,file_version)}>Inspect {f.id} ↗</a></div>)}
   {!options.length&&<p>Label the Figma frames Brand guidelines, Typography, Logo or Moodboard and refresh.</p>}
   <label>Approved usage, typography, voice, positioning and exclusions<textarea rows={7} name="guide" required maxLength={6000}
     defaultValue={sameFile?brand.guide:''} placeholder="State the approved fonts, colours, logo rules, audience and tone. Include any channel-specific exceptions."/></label>
   <label><input type="checkbox" required/> I reviewed these sources and resolved conflicting guidance.</label>
   <button className={button} disabled={!options.length}>Approve brand version {(brand?.version||0)+1}</button>
  </form>
 </details>
}
function Page({focused,choice,page,match,source,save,project,open,owner}){
 const frames=source?.catalog.frames.filter(f=>f.kind==='website')||[]
 const pin=source?.pins[page.id]
 const stale=!!pin&&(pin.version!==source.file_version||choice?.status==='unmatched')
 const suggested=choice?.status==='review'?choice:null
 const [pair,select]=useState({desktop:suggested?.desktop||(!stale&&match?.desktop)||'',mobile:suggested?.mobile||(!stale&&match?.mobile)||''})
 const [query,search]=useState('')
 const missing=[page.mode==='undecided'?'Search intent':null,!page.brief?'Brief':null,!page.seo?'SEO metadata':null,!page.audit?'Audit':null].filter(Boolean)
 const release=page.release?.outcome
 const d=page.delivery
 const links=source&&Object.entries(pair).map(([mode,id])=>id&&<a key={mode} target="_blank" rel="noreferrer" href={link(source.file_key,id,source.file_version)}>Review {mode} ↗</a>)
 const [library,display]=useState(false)
 const [unassigned,missingItem]=useState(false)
 const step=nextStep(page,stale,match?.issues)
 function submit(e){
  e.preventDefault()
  save('brief',{page:page.id,revision:page.revision,...Object.fromEntries(new FormData(e.currentTarget))})
 }
 const ref=useRef(null)
 useEffect(()=>{
  if((focused||window.location.hash==='#delivery-'+page.id)&&ref.current){
   ref.current.open=true
   ref.current.scrollIntoView({block:'start'})
  }
 },[page.id,focused])
 return <details className="sd-section" ref={ref} id={'delivery-'+page.id}>
  <summary>{page.title} · {step}</summary>
  {pin&&<p className={stale?'tw-note':''}>Desktop {pin.desktop} · Mobile {pin.mobile} · {stale?'Selection needs review':suggested?'Confirm suggested pair':'Saved selection'}</p>}
  <p><strong>Next · {step}</strong> · {page.path} · Brief v{page.revision}</p>
  {(!pin||stale||suggested)&&<p className="tw-note">Check both desktop and mobile frames against the latest approved copy. Resolve changed selections before handoff.</p>}
  <p>Plan approval covers scope. Publication needs separate authorization for the reviewed draft.</p>
  {d&&<div className="sd-progress" aria-label="Current page progress">{[
    ['Brief',!!page.brief&&page.mode!=='undecided'],['Desktop + mobile pinned',!!pin&&!stale&&!suggested],['Work approved',d.approved],['WordPress draft linked',d.current],
    ['SEO',d.seoMatches],['Design QA',d.qa&&d.accepted],['Release authorized',d.authorized],['Live verified',step==='Verified live']
   ].map(([label,ready])=><span key={label} data-ready={!!ready}>{ready?'✓ ':'○ '}{label}</span>)}</div>}
  <details><summary>Verify this WordPress revision</summary>
   <p>Compare the approved copy and both Figma frames at six widths. Check links, forms, SEO title and description, canonical URL and indexing. Record acceptance against this draft. Verify the live page separately after authorized release.</p>
   {d?.package&&<p>Package · {String(d.package).slice(0,12)}</p>}
  </details>
  {d?.built&&<p>Latest conversion · {stamp(d.built)}{release==='succeeded'&&Date.parse(d.built)>Date.parse(page.release.at)?' · The earlier publication covers a previous version.':''}</p>}
  {d?.site&&<p>Shared layout · {d.site.family} · {d.site.current?'Current':'Rebind before review'}</p>}
  <p>{page.path} · {page.targets.map(t=>t.query).join(', ')||page.mode} · Last SEO audit {stamp(page.audit)}</p>
  {release&&<p>Publication history · {release} · {stamp(page.release.at)}</p>}
  {missing.length>0&&<p>Check before handoff · {missing.join(' · ')}</p>}
  {page.brief&&<p className="whitespace-pre-wrap">{page.brief}</p>}
  {page.mode==='undecided'&&page.revision>0&&<form onSubmit={submit}>
    <label>Search plan<select name="mode"><option value="targets">Target organic searches</option><option value="none">No organic target</option></select></label>
    <div className="sd-line"><input placeholder="Primary keyword" aria-label="Primary keyword" name="query"/><input placeholder="Search intent" aria-label="Search intent" name="intent"/><input placeholder="Locale, e.g. en-GB" aria-label="Locale" name="locale"/></div>
    <label>Page brief<textarea name="brief" required maxLength={6000} defaultValue={page.brief} placeholder="Audience, offer, evidence, structure, links and call to action"/></label>
    <button className={button}>Save plan to Website</button>
  </form>}
  {focused&&page.mode==='undecided'&&!page.revision&&<p>Ask the owner to confirm the search plan in Website → Keywords for this imported page.</p>}
  {source&&<>
   <p>{suggested?'Latest scan suggests desktop '+suggested.desktop+' and mobile '+suggested.mobile+'. Review both before confirming.':stale?'The previous selection needs review. Choose both designs from this scan.':match.issues.join(' · ')|| (pin?'Confirmed by manager':'Matched automatically')}</p>
   <details open={stale||match.issues.length>0||undefined}><summary>Check or change frame selection</summary>
    {stale&&<p>Previously selected · {pin.desktop} / {pin.mobile} {['desktop','mobile'].every(k=>frames.some(f=>f.id===pin[k]))&&<button type="button" className={button} onClick={()=>select({desktop:pin.desktop,mobile:pin.mobile})}>Review previous pair</button>}</p>}
    {suggested&&<button type="button" className={button} onClick={()=>select({desktop:suggested.desktop,mobile:suggested.mobile})}>Review suggested pair</button>}
    <input type="search" placeholder="Filter website frames" aria-label="Filter website frames" value={query} onChange={e=>search(e.target.value)}/>
    {['desktop','mobile'].map(mode=><label key={mode}>{mode}
     <select value={pair[mode]} onChange={e=>select({...pair,[mode]:e.target.value})}><option value="">Choose a design</option>
      {frames.filter(f=>f.id===pair[mode]||[f.name,f.page,f.id].join(' ').toLowerCase().includes(query.toLowerCase())).map(f=><option key={f.id} value={f.id}>{f.page} / {f.name} · {f.id}</option>)}
     </select></label>)}
    <button className={button} disabled={!pair.desktop||!pair.mobile||pair.desktop===pair.mobile} onClick={()=>save('pin',{page:page.id,...pair})}>Confirm frame pair</button>
   </details>
   <div className="sd-line">{links}</div>
  </>}
  {d?.current&&<DraftReview key={d.source+'/'+d.package} page={page} project={project} onReport={()=>save('read',{})}
   links={source&&!stale&&match&&!match.issues.length&&['desktop','mobile'].map(mode=>match[mode]&&<a key={mode} target="_blank" rel="noreferrer" href={link(source.file_key,match[mode],source.file_version)}>Compare matched {mode} ↗</a>)}/>}
  <button type="button" className={button} aria-expanded={library} onClick={()=>display(!library)}>{library?'Close shared layouts':'Reuse site header, sections and footer'}</button>
  {library&&<SiteLibrary project={{project_id:project}} initialPage={page.id} inline refresh={()=>save('read',{})}/>}
  {open&&<button type="button" className={button} onClick={()=>missingItem(open(page.id)===false)}>Open assignment & review</button>}
  {unassigned&&<p role="status">No matching assignment in this workspace. Check the page in Project Work and refresh.</p>}
  {owner&&<div className="sd-line">{['keywords','content','design','onpage','technical','wordpress'].map(area=><a key={area} href={pageWorkspacePath(project,page.id,area)}>{area}</a>)}</div>}
 </details>
}
export default function DeliveryDesk({id,name,actor,focusPage,owner=false,open,refresh,brandOnly=false}){
 const [data,set]=useState(null),[busy,spin]=useState(false),[error,fail]=useState(''),[notice,report]=useState('')
 const [locked,lock]=useState(false)
 const active=useRef(false),pending=useRef(false)
 const run=useCallback(async(action='read',input={})=>{
  if(pending.current)return
  pending.current=true;spin(true);fail('');report('')
  try{
   if(action==='scan'){
    const r=await supabase.functions.invoke('sphere-website',{body:{action,project_id:id}})
    if(r.error)throw Error('The scan did not finish. The last saved scan is still shown. Refresh status before retrying.')
   }
   const result=await supabase.rpc('sphere_delivery',{p_project:id,p_action:action==='scan'?'read':action,p_input:input})
   if(result.error||result.data?.project!==id)throw Error(result.error?.message||'The project changed. Refresh the workspace.')
   if(active.current){
    set(result.data)
    if(action!=='read'){window.dispatchEvent(new CustomEvent('sphere-delivery-updated',{detail:id}));report(action==='scan'?'Figma scan complete. No designs were approved.':'Saved to this project.');refresh?.()}
   }
  }catch(e){if(active.current){fail(e.message);if(action==='read')set(null)}}
  finally{pending.current=false;if(active.current)spin(false)}
 },[id,refresh])
 useEffect(()=>{active.current=true;run();return()=>{active.current=false}},[run])
 const source=deliverySource(data?.source)
 const project={id,name,organization_id:data?.org}
 const matches=source?matchPages(data.pages,source.catalog.frames,source.pins):[]
 function save(action,input){run(action,{generation:source?.generation,version:source?.file_version,revision:source?.revision,...input})}
 if(brandOnly)return source?<div className="sd-desk">
  <fieldset disabled={busy}><Brand projectId={id} key={source.file_version+':'+data.brand?.version} source={source} brand={data.brand} save={save}/></fieldset>
  <Artwork key={id} project={id} manage revision={data.brand?.version+':'+source.generation}/>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 </div>:null
 return <section aria-label="Website delivery" className="sd-desk workspace-card">
  <div className="sd-line"><h2>Website delivery</h2><button className={button} disabled={busy||locked} onClick={()=>run()}>Refresh status</button></div>
  {error&&<p role="alert">{error}</p>}{(busy||notice)&&<p role="status">{busy?'Checking project…':notice}</p>}
  {data&&<fieldset disabled={busy}>
   {id==='90d76f02-69a6-47e2-b77e-7bac5adf6f2c'&&<BuildQueue project={id} pages={data.pages}/>}
   <div className="sd-counts">
    <div><strong>{source?matches.filter(m=>!m.issues.length&&(!source.pins[m.id]||source.pins[m.id].version===source.file_version)).length+' / '+matches.length:'—'}</strong>Frame pairs</div>
    <div><strong>{data.pages.filter(p=>p.mode==='undecided').length}</strong>Need search plan</div>
    <div><strong>{data.pages.filter(p=>p.release?.outcome==='unresolved'||p.delivery?.hold||p.delivery?.stage==='reconcile').length}</strong>Release holds</div>
   </div>
   {!owner&&<details className="sd-section" open={new URLSearchParams(window.location.search).has('connector')||undefined}><summary>Connect website accounts</summary>
     <ProjectFigma project={project} scoped initiallyOpen={new URLSearchParams(window.location.search).get('connector')==='figma'}/>
     <SearchConsoleSettings initiallyOpen={new URLSearchParams(window.location.search).get('connector')==='gsc'} workspace={{project}} actorId={actor} returnPath={'/sphere/workspace/projects/'+id+'?tab=overview&settingsView=connectors&connector=gsc'} showBinding/>
     <WordPressConnectorDownload/>
     {data.engagement?<WordPressOwnerPairing scope={{organizationId:data.org,projectId:id,engagementId:data.engagement,actorId:actor,managerPair:true}} projectName={name} mode="production" onBusy={lock} onSaved={()=>run()} currentSite={data.live}/>:<p>Start an engagement to pair WordPress.</p>}
   </details>}
   <p>WordPress · {data.live?data.live.url+' · '+data.live.status:'No live target'}</p>
   <p>Search Console · {data.site||'No property'} · {data.import?data.import.rows+(data.import.rows===1?' page through ':' pages through ')+data.import.through:'No completed import'}</p>
   {data.binding&&<div className="sd-line"><span>{data.sync?.enabled?'Daily · '+data.sync.state:'Daily import paused'}</span>
    <button className={button} onClick={()=>run('tracking',{binding:data.binding,revision:data.revision,enabled:!data.sync?.enabled})}>{data.sync?.enabled?'Pause daily import':'Start daily import'}</button></div>}
   <div className="sd-line"><span>Figma · {source?'Last scan '+stamp(source.checked):data.file?'Scan required':'No file'}</span>
    {data.file&&<button className={button} onClick={()=>run('scan')}>Scan Figma now</button>}</div>
   {source&&<Brand projectId={id} key={source.file_version+':'+data.brand?.version} source={source} brand={data.brand} save={save}/>}
   {source&&<Artwork key={id} project={id} manage revision={data.brand?.version+':'+source.generation}/>}
   <h3>Page handoffs</h3>
   {!data.pages.length&&<p>Create the sitemap in Website to match designs.</p>}
   {data.pages.map((page,i)=><Page focused={page.id===focusPage} choice={data.frame_choices?.[page.id]} key={[id,page.id,page.revision,source?.generation].join('/')} {...{page,source,save,open,owner}} match={matches[i]} project={id}/>)}
   <p>Review desktop and mobile layouts, links, forms, canonical URL, indexing and schema in the draft before authorizing release.</p>
  </fieldset>}
 </section>
}

import ReviewedWordPressDraft from './ReviewedWordPressDraft.jsx'
import WebsiteManagerControls,{RenderedCheck} from './WebsiteManagerControls.jsx'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'

const btn='workspace-button'
const input='block mt-1 border rounded-lg w-full p-2 bg-transparent'
const checks=[
  ['private','Reopened the unpublished draft and checked its post ID'],
  ['fonts','Typography and web fonts on the actual private site'],['desktop','Desktop layout'],['mobile','Mobile layout'],['media','Approved images and placements'],
  ['forms','Quote and contact flows tested without sending real messages'],
  ['links','Navigation, dependencies and destination links'],['seo','Rendered title and metadata match the approved fields'],
]
const stages={hold:'Public release on hold',implementation:'Implementation pending',client:'Client decision needed',
  qa:'Staging review',release:'Release decision',manual:'Manual delivery required',verification:'Verify the public result',
  verified:'Verified',reconcile:'Reconcile the existing attempt',automatic:'Supported Facebook format'}
const safeURL=value=>/^https:\/\/[^\s]+$/i.test(value||'')
function EvidenceActions({state:s,run,busy}) {
  const page=s.provider==='wordpress',audit=s.evidence||{},stage=s.state
  const [note,write]=useState('')
  const [report,inspect]=useState(null)
  const [checksDone,mark]=useState({})
  const [checked,check]=useState(false)
  const [url,link]=useState('')
  const [account,confirmAccount]=useState('')
  const [when,date]=useState('')
  const manual=s.provider==='manual'
  const proofUrl=page?s.url:audit.receipt?.url
  const health=s.observation
  const liveReady=!page||(health?.applied===true&&health.state==='verified'&&health.status===200&&
    health.version===s.seo&&Date.parse(health.at)>Date.now()-86400000)
  const notes=<label className="block">What did you check?
    <textarea className={input} rows={2} value={note} onChange={e=>write(e.target.value)} maxLength={2000} placeholder="Record the observed result and any evidence reference."/>
  </label>
  if(s.hold)return <div className="workspace-action-warning rounded-xl p-3 space-y-1">
    <strong>Conversion passed · Team reported</strong>
    <p>Photo decision pending · {s.paired?'Private draft linked':'Private draft pending'}</p>
    <p>Public release on hold. Confirm Soban’s preview and photo choice, About Us destination, contact forms and responsive checks. Leave the existing site and original files unchanged.</p>
  </div>
  if(!s.approved)return <p>Awaiting approval of the current copy and any required design.</p>
  if(s.client)return <p>Obtain client approval for this exact design before delivery.</p>
  if(stage==='reconcile')return <p role="alert">The destination manager must reconcile the original provider attempt before any new action. Do not resend or substitute a manual link.</p>
  if(stage==='verified')return <p className="workspace-action-success rounded-xl p-3">
    {page?'Live page checked':'Manual receipt inspected by manager'} · {audit.verify.note}
  </p>
  if(stage==='automatic')return <p>Use the Facebook delivery controls to approve a schedule and check the provider receipt.</p>
  return <fieldset disabled={busy} className="space-y-3">
    {page&&<>
      <div className="grid gap-2 sm:grid-cols-2">
        <p><strong>SEO title</strong><br/>{s.seo_fields.title||'Missing'}</p>
        <p><strong>Description</strong><br/>{s.seo_fields.description||'Missing'}</p>
      </div>
      {s.keywords&&<small>Editorial keywords · {s.keywords}</small>}
      <p>{s.seo_matches?'SEO v'+s.seo_number+' matches this copy':'SEO draft required'} · {s.paired?'Private draft #'+s.paired.post:'No linked private draft'}</p>
      {s.seo_url_changed&&<p role="alert">The page URL changed. Review existing canonical and indexing choices in the SEO workspace.</p>}
      {!s.seo_url_changed&&s.seo_fields.title&&s.seo_fields.description&&!s.seo_matches&&s.manager&&s.url&&<>
        <small>Preserves existing canonical, indexing, schema and breadcrumb settings for this URL.</small>
        <button type="button" className={btn} onClick={()=>run('seo')}>Prepare SEO draft</button>
      </>}
      {stage==='implementation'&&<ul className="list-disc pl-5">
        {(!s.seo_fields.title||!s.seo_fields.description)&&<li>Submit and approve complete SEO fields.</li>}
        {!s.url&&<li>Add the page URL in website inventory.</li>}
        {!s.target&&<li>Ask an administrator to connect the publishing site.</li>}
        {!s.paired&&<li>Save, reopen and pair an unpublished WordPress draft for this page.</li>}
        {!s.source?.qa&&<li>Complete the saved design or staging QA for this site.</li>}
        {!s.source?.approval&&<li>Obtain the separate website approval for that QA.</li>}
      </ul>}
      {stage==='qa'&&(s.can_qa?<>
        <RenderedCheck state={s} report={report} onChange={value=>{inspect(value);mark({})}}/>
        {checks.map(([key,label])=><label key={key} className="flex items-start gap-2">
          <input type="checkbox" checked={!!checksDone[key]} onChange={e=>mark({...checksDone,[key]:e.target.checked})}/>{label}
        </label>)}
        {notes}
        <button type="button" className={btn} disabled={!report||note.trim().length<10||checks.some(([key])=>!checksDone[key])}
          onClick={()=>run('qa',{rendered:report.rendered,preview:report.preview,note,checks:checksDone})}>Compare copy and record staging QA</button>
      </>:<p>The assigned writer or manager checks the rendered page.</p>)}
      {audit.qa&&<p>{audit.qa.method==='signed_wordpress_draft'?'Reviewed WordPress draft QA':'Staging QA'} · {audit.qa.note}</p>}
    </>}
    {!page&&!s.manual&&<p>Attach an approved, retained creative before manual delivery.</p>}
    {!page&&s.manual&&!s.connected&&<p>Confirm the project service, release date and destination before manual release.</p>}
    {!s.granted&&<p>{page?'An organization owner or a manager with access to this WordPress site must authorize and verify release.':'A manager with publishing rights for this destination must authorize and verify release.'}</p>}
    {s.granted&&(stage==='release'||(stage==='manual'&&s.connected))&&(
      !audit.authorize?<button type="button" className={btn} onClick={()=>{
        if(window.confirm('Authorize this exact package for '+s.destination+'? This records a decision only.'))
          run('authorize',{confirmed:true,qa:audit.qa?.id})
      }}>Authorize {page?'website release':'manual publication'}</button>:
      page?<p>Release authorized. Review the current destination and confirm publication separately.</p>:<>
        <p>Manual delivery required. After posting the approved version on the specified account, record the original evidence.</p>
        <label className="block">{manual?'Post URL under '+s.origin:'Facebook post or reel URL'}<input type="url" className={input} value={url} onChange={e=>link(e.target.value)}/></label>
        <label className="block">{manual?'Confirm account':'Confirm Facebook Page ID'}<input className={input} value={account} onChange={e=>confirmAccount(e.target.value)}/></label>
        <label className="block">Published at · {Intl.DateTimeFormat().resolvedOptions().timeZone}
          <input className={input} type="datetime-local" step="1" value={when} onChange={e=>date(e.target.value)}/>
        </label>
        <button type="button" className={btn} disabled={!safeURL(url)||account!==s.account||!Number.isFinite(Date.parse(when))}
          onClick={()=>run('receipt',{url,account,published:new Date(when).toISOString(),authorization:audit.authorize.id})}>Record manual receipt</button>
      </>
    )}
    {stage==='verification'&&s.granted&&<>
      {!liveReady&&<p>Verify the published SEO version and page health within 24 hours of final inspection.</p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/>
        I opened the public result and matched its destination, time, copy and creative to the approved version.
      </label>
      {notes}
      <button type="button" className={btn} disabled={!liveReady||!checked||note.trim().length<10||!safeURL(proofUrl)}
        onClick={()=>run('verify',{checked,note,url:proofUrl,command:s.command?.id,receipt:audit.receipt?.id,account:s.account})}>Confirm inspection</button>
    </>}
  </fieldset>
}

export default function SphereDeliveryEvidence({projectId,kind,sourceId,onChanged}) {
  const [state,set]=useState(null)
  const [error,fail]=useState('')
  const [revision,refresh]=useState(0)
  const [busy,spin]=useState(false)
  const attempt=useRef(null)
  const lock=useRef(false)
  const supported=['page','project_task','engagement_work_item'].includes(kind)
  useEffect(()=>{
    set(null)
    fail('')
    if(!supported)return
    const controller=new AbortController()
    async function read(){
      const {data,error}=await supabase.rpc('sphere_delivery_evidence',{
        p_project:projectId,p_kind:kind,p_card:sourceId,
      }).abortSignal(controller.signal)
      if(controller.signal.aborted)return
      if(error)throw error
      set(data)
    }
    read().catch(()=>{if(!controller.signal.aborted)fail('Delivery checks unavailable. Reopen the work or review access.')})
    return ()=>controller.abort()
  },[projectId,kind,sourceId,revision,supported])
  useEffect(()=>{
    function changed({detail}){
      if(detail?.projectId===projectId&&detail.kind===kind&&detail.sourceId===sourceId)refresh(n=>n+1)
    }
    window.addEventListener('sphere-channel-changed',changed)
    return ()=>window.removeEventListener('sphere-channel-changed',changed)
  },[projectId,kind,sourceId])
  if(!supported||(!error&&!state))return null
  async function run(action,fields={}){
    if(lock.current)return
    lock.current=true;spin(true);fail('')
    const input={...fields,target:state.target,package:state.package}
    const key=JSON.stringify([projectId,kind,sourceId,action,input])
    if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
    try{
      const {error}=await supabase.rpc('sphere_delivery_evidence',{p_project:projectId,p_kind:kind,p_card:sourceId,
        p_action:action,p_input:{...input,request:attempt.current.id}})
      if(error)throw error
      attempt.current=null
      window.dispatchEvent(new CustomEvent("sphere-evidence-changed",{detail:{projectId,kind,sourceId}}))
      refresh(n=>n+1)
      onChanged?.()
    }catch(e){fail(e.code==='P0001'||e.code==='40001'?e.message:'Could not confirm the decision. Refresh before trying again.')}
    finally{lock.current=false;spin(false)}
  }
  const receipt=state?.evidence?.receipt
  const url=state?.url||receipt?.url
  return <section className="workspace-card p-4 mt-4 space-y-3 break-words" aria-label="Delivery evidence">
    <div className="flex flex-wrap justify-between gap-2 items-center">
      <h3 className="font-semibold">Delivery evidence</h3>
      <button type="button" className={btn} disabled={busy} onClick={()=>refresh(n=>n+1)}>Refresh checks</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {state&&<>
      <p><strong>{stages[state.state]}</strong> · {state.destination||'Publishing setup required'}</p>
      {['facebook','manual'].includes(state.provider)&&<p>{state.provider==='manual'?'Account':'Facebook Page'} · {state.account||'Not connected'} · {state.day||'Date required'} {state.timezone} {state.filename&&'· '+state.filename}</p>}
      {state.command&&<p>WordPress · {state.command.state} · {state.command.id}</p>}
      {safeURL(url)&&<a className="underline" href={url} target="_blank" rel="noreferrer">{url} ↗</a>}
      {receipt&&<p>Account {receipt.account} · {new Date(receipt.published).toLocaleString()} · Reported manually</p>}
      {state.provider==='wordpress'&&state.can_review_signed_draft&&<ReviewedWordPressDraft
        key={[projectId,sourceId,state.package,state.target,state.state].join('/')} projectId={projectId} pageId={sourceId} state={state} run={run} busy={busy}/>}
      {state.provider==='wordpress'&&<WebsiteManagerControls key={'manager/'+state.package+state.state} state={state}
        refresh={()=>{refresh(n=>n+1);onChanged?.()}}/>}
      <EvidenceActions key={state.package+state.state} state={state} run={run} busy={busy}/>
    </>}
  </section>
}

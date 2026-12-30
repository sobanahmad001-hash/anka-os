import SalesSupply,{Contribution} from './SalesSupply.jsx'
import {prepareBrief} from '../data/salesPrecall.js'
import {teamSummary} from '../data/salesWork.js'
import {callBrief,contactChannels} from '../data/salesCallBrief.js'
import {SalesOwnerResearch} from './SalesOwnerResearch.jsx'
import HunterSetup,{invoke} from './SalesHunter.jsx'
import SalesApify from './SalesApify.jsx'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {parseSalesCsv} from '../data/salesCsv'
import {workbookTabs} from '../data/salesWorkbook'
import {suggestedSplit} from '../data/salesLeadPlan.js'
import {parseProspects,prepareEvidence,splitPlan,hunterEstimate,reviewMatch} from '../data/salesProspects.js'
import './salesProspects.css'

const labels={review:'Needs review',ready:'Approved',hold:'Manual review',duplicate:'Duplicate hold',assigned:'Assigned',blocked:'Suppressed'}
const nameOf=r=>r.person.company||r.person.name
const identity=r=>({id:r.id,revision:r.revision})
const link=(url,label)=>/^https?:\/\//i.test(url||'')?<a href={url} rel="noreferrer" target="_blank">{label}</a>:null

export function ProspectEvidence({person, evidence, intel}){
 return <div className="prospect-evidence">
 {person.notes&&<p style={{whiteSpace:'pre-wrap'}}>{person.notes}</p>}
 {person.brief&&<p>{person.brief}</p>}
 <dl>{Object.entries({name:'Contact',company:'Company',city:'City',address:'Address',category:'Category',license:'License',license_status:'License status',licensee:'License holder',permit:'Permit',permit_date:'Permit date',owner:'Confirmed owner',main_phone:'Main phone',direct_phone:'Direct phone',public_email:intel?.report?.verification?.status==='invalid'?'Invalid public email':'Public email',verified_email:'Verified email',other_emails:'Other public emails',research:'Research notes',hold_reason:'Review reason'}).map(([key,label])=>person[key]?<div key={key}><dt>{label}</dt><dd>{person[key]}</dd></div>:null)}</dl>
 {!person.owner&&!intel?.report?.owner?.name&&<p>Owner unconfirmed. A license or verified email does not establish ownership.</p>}
 {link(person.website,'Website')} {link(person.owner_source,'Ownership evidence')} {link(person.verification_source,'Email verification')}
 {evidence?.map((ev,i)=><details key={i}><summary>{ev.source} · {ev.date}</summary>{link(ev.url,'View source')}
 {Object.entries(ev.facts||{}).map(([k,v])=><p key={k}>{k.replaceAll('_',' ')} · {String(v)}</p>)}</details>)}
 </div>
}

export default function SalesProspects({org,onChange,ownerMode=false,open,navigate}){
 const managed=org==='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
 const [supply,setSupply]=useState(null),[campaign,chooseCampaign]=useState(''),[reason,explain]=useState('')
 const liveCampaigns=supply?.campaigns.filter(c=>c.status==='live')||[]
 const strategy=liveCampaigns.find(c=>c.id===campaign)

 const [plan,setPlan]=useState([]),[planError,setPlanError]=useState('')
 const [batches,setBatches]=useState([]),[batch,setBatch]=useState(''),[agents,setAgents]=useState([])
 const [rows,setRows]=useState([]),[ids,setIds]=useState([]),[counts,setCounts]=useState({}),[state,setState]=useState('review')
 const [page,setPage]=useState(0),[query,setQuery]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const [busy,setBusy]=useState(false),[version,reload]=useState(0),[sheets,setSheets]=useState([]),[tab,setTab]=useState(0)
 const [mode,setMode]=useState('import'),[source,setSource]=useState('Apify'),[label,setLabel]=useState('')
 const [url,setUrl]=useState(''),[date,setDate]=useState(''),[industry,setIndustry]=useState('HVAC')
 const [preview,setPreview]=useState(null)
 useEffect(()=>{
  let live=true
  setPlan([]);setPlanError('')
  supabase.rpc('sales_lead_plan',{org}).then(({data,error})=>{
   if(!live)return
   if(error)setPlanError('Could not refresh suggestions. Manual review is available.')
   else setPlan(data||[])
  })
  return ()=>{live=false}
 },[org,version])
 useEffect(()=>{
  let current=true
  Promise.all([supabase.rpc('sales_prospect_list',{org}),supabase.rpc('sales_team_roster',{org})]).then(([a,b])=>{
   if(!current)return
   if(a.error||b.error){setError((a.error||b.error).message);return}
   setBatches(a.data);setAgents(b.data.filter(x=>x.status==='active'))
   if(!batch&&a.data.length)setBatch((a.data.find(x=>x.waiting>0)||a.data[0]).batch)
  })
  return ()=>{current=false}
 },[org,batch,version])
 useEffect(()=>{
  if(!batch)return
  let current=true
  setRows([]);setIds([]);setPage(0);setCounts({});setPreview(null)
  supabase.rpc('sales_prospect_list',{org,batch_id:batch}).then(({data,error})=>{
   if(current){if(error)setError(error.message);else setRows(data)}
  })
  return ()=>{current=false}
 },[org,batch,version])
 const [coverage,setCoverage]=useState('')
 const [filters,filter]=useState({}),[work,setWork]=useState(null)
 useEffect(()=>{
  if(managed)return
  let live=true
  supabase.rpc('sales_work_board',{org}).then(({data,error})=>{
   if(live)setWork(!error&&data?teamSummary(data):null)
  })
  return ()=>{live=false}
 },[org,version,managed])
 const fields=[['sector','Industry','industry'],['city','Territory','city']]
 const filtered=rows.filter(r=>reviewMatch(r,contactChannels(r.person,r.intel?.report),filters)&&(!coverage||coverage===r.intel?.state||coverage==='ai'&&r.intel?.report?.pitch?.ai||coverage==='owner'&&!!(r.person.owner||r.intel?.report?.owner?.name)&&!r.intel?.report?.conflict)&&(state==='all'||r.state===state)&&JSON.stringify([r.person,r.intel?.report]).toLowerCase().includes(query.trim().toLowerCase()))
 const waiting=filtered.filter(r=>r.state==='review').map(r=>callBrief({details:r.person,intel:r.intel}))
 const selected=rows.filter(r=>ids.includes(r.id))
 const eligible=filtered.filter(r=>!r.restriction&&r.state!=='hold'&&!['duplicate','blocked'].includes(r.state)&&!r.archived)
 const estimate=hunterEstimate(selected)
 const who=id=>agents.find(a=>a.agent_id===id)?.agent_name||id
 function clear(){setPreview(null);setIds([]);setCounts({});setPage(0)}
 async function reviewHold(event,r){
  event.preventDefault()
  const operation=r.state==='hold'?'release':'hold'
  const note=new FormData(event.currentTarget).get('note').trim()
  if(!note||busy)return
  setBusy(true);setError('')
  try{
   const {error}=await supabase.rpc('sales_supply_change',{org,operation,payload:{...identity(r),note}})
   if(error)throw error
   clear();reload(v=>v+1);onChange()
   setNotice(operation==='release'?'Returned to review. Approval is still required.':'Prospect placed on hold.')
  }catch(e){setError(e.message||'Refresh and check the prospect before retrying.')}
  finally{setBusy(false)}
 }
 async function read(file){
  setSheets([]);setTab(0);setPreview(null);setError('')
  if(!file)return
  try{
   if(file.size>5*1024*1024)throw Error('Use a file under 5 MB.')
   setSheets(file.name.toLowerCase().endsWith('.xlsx')?workbookTabs(new Uint8Array(await file.arrayBuffer())).map(t=>({name:t.name,rows:t.read()})):[{name:file.name,rows:parseSalesCsv(await file.text())}])
   setLabel(file.name.slice(0,120))
  }catch(e){setError(e.message)}
 }
 const suggested=managed?[]:suggestedSplit(plan,batch,filtered,state,ids)
 function previewSplit(){
  if(!suggested.length||busy)return
  setError('');setNotice('');setCounts({})
  setIds(suggested.map(r=>r.id))
  setPreview({org,request_id:crypto.randomUUID(),action:state==='review'?'approve':'assign',items:suggested,label:''})
  requestAnimationFrame(()=>document.getElementById('sales-review-changes')?.scrollIntoView({block:'start'}))
 }
 function review(action){
  setError('');setNotice('');setPreview(null)
  try{
   let items=selected.map(identity)
   if(['import','enrich'].includes(action)){
    items=parseProspects(sheets[tab]?.rows||[],{source,source_url:url,source_date:date,industry})
    if(action==='enrich')items=prepareEvidence(items,selected)
   }
   if(action==='assign'||action==='reassign')items=splitPlan(selected,agents,counts)
   if(managed&&['approve','assign','reassign'].includes(action)){
    if(!strategy)throw Error('Choose a live campaign for these leads.')
    if(action!=='assign'&&!reason.trim())throw Error('Add a short review or transfer reason.')
    items=items.map(x=>({...x,campaign,reason:reason.trim()}))
   }
   if(!items.length)throw Error('Select prospects first.')
   setPreview({org,request_id:crypto.randomUUID(),action,items,label});requestAnimationFrame(()=>document.getElementById('sales-review-changes')?.scrollIntoView({block:'start'}))
  }catch(e){setError(e.message)}
 }
 async function submit(input){
  const preview=input?.request_id?input:null
  if(!preview||busy)return false
  setBusy(true);setError('')
  try{
   const {data,error}=await supabase.rpc('sales_prospect_action',preview)
   if(error)throw error
   const skipped=Object.entries(data.skipped).map(([reason,n])=>reason.replaceAll('_',' ')+': '+n).join(' · ')
   setNotice(data.changed+' updated. '+(data.noted?data.noted+' notes added to existing contacts. ':'')+(skipped?'Skipped or held · '+skipped:''))
   if(preview.action==='import'&&data.changed){filter({});setCoverage('');setBatch(data.request);setState('all');setQuery('')}
   if(['import','enrich'].includes(preview.action))setSheets([])
   if(preview.action==='approve'){setState('ready');setNotice(data.changed+' approved. Preview the split or set agent counts below to assign.')}
   clear();explain('');reload(v=>v+1);onChange();return true
  }catch(e){setError(e.message||'Could not confirm. Retry the same preview to avoid duplicates.');return false}
  finally{setBusy(false)}
 }
 return <div className="prospect-pool">
 {managed&&<SalesSupply {...{org,plan,version,open,navigate,submit,busy}} onData={setSupply} refresh={()=>{clear();reload(v=>v+1)}} selectBatch={(id,s)=>{clear();filter({});setBatch(id);setState(s);setQuery('');setCoverage('');document.getElementById('sales-stock')?.scrollIntoView()}}/>}
 {managed&&supply?.role==='manager'&&<Contribution org={org}/>}
 <div id="sales-stock"/>
 <div className="so-head"><div><small>Private lead pool</small><h2>Review and assign</h2></div>
 <button onClick={()=>{clear();reload(v=>v+1)}} disabled={busy}>Refresh inventory</button></div>
 {planError&&<p role="alert">{planError}</p>}
 {!managed&&plan.length>0&&<section className="sales-desk-card">
 <h3>Today’s suggested split</h3>
 <p>Based on territory, industry and daily capacity. Approval keeps leads private. Only a confirmed assignment sends them to an agent.</p>
 <div className="prospect-fields">{plan.map(a=><div className="prospect-row" key={a.id}><strong>{a.label}</strong>
 {a.enabled?<><p>{a.city}, {a.state} · {a.sector} · {a.day}</p>
 <p>{a.claimed} of {a.allowance} allocated · {a.interested} interested</p>
 <p>{a.items.filter(p=>p.state==='ready').length} approved · {a.items.filter(p=>p.state==='review').length} for review · {Math.max(0,a.remaining-a.items.length)} short</p>
 <small>{a.generation?'Auto refill on · '+a.search_listings_left+' listings left in today’s UTC budget':'Auto refill off'}{a.phase&&' · Last search '+a.phase}</small>
 {a.phase==='starting'&&<p>Start unconfirmed. Check Apify Runs before another search.</p>}
 {batches.filter(b=>a.items.some(p=>p.batch===b.batch)).map(b=><div key={b.batch}>
 {['ready','review'].map(s=>{const n=a.items.filter(p=>p.batch===b.batch&&p.state===s).length
 return n>0?<button type="button" key={s} disabled={busy} onClick={()=>{clear();setQuery('');setCoverage('');filter({});setBatch(b.batch);setState(s)}}>{b.label} · {n} {s==='ready'?'approved':'to review'}</button>:null})}</div>)}
 </>:<p>No enabled territory. Set a daily allowance in Team or use a manual split.</p>}</div>)}</div>
 </section>}
 {work&&<div className="so-metrics">{work.agents.map(a=><div key={a.id}><b>{a.label}</b><small>{a.territory||'No territory'}</small>
 <p>{a.assigned} assigned · {a.ready} ready to call · {a.due} tasks due</p></div>)}</div>}
 <div role="status">{busy?'Saving…':notice}</div>{error&&<p role="alert">{error}</p>}
 <div className="so-stages">{['review','ready','assigned','hold'].map(k=><button key={k} aria-pressed={state===k} onClick={()=>{clear();setState(k)}}>{labels[k]} · {rows.filter(r=>r.state===k).length}</button>)}</div>
 <section className="sales-desk-card">
 <div className="prospect-fields"><label>Batch<select value={batch} onChange={e=>{clear();setState('review');setQuery('');setCoverage('');filter({});setBatch(e.target.value)}}>{batches.map(b=><option key={b.batch} value={b.batch}>{b.label} · {b.waiting||0} to review · {b.total} · {new Date(b.started).toLocaleDateString()}</option>)}</select></label>
 <label>Status<select value={state} onChange={e=>{clear();setState(e.target.value)}}><option value="all">All</option>{Object.entries(labels).map(([key,v])=><option key={key} value={key}>{v} ({rows.filter(r=>r.state===key).length})</option>)}</select></label>
 <label>Research<select value={coverage} onChange={e=>{clear();setCoverage(e.target.value)}}><option value="">All</option>
 {Object.entries({ready:'Sourced brief',ai:'AI suggestion',owner:'Owner evidence',missing:'Missing source',review:'Check evidence',blocked:'Ineligible',failed:'Failed'}).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
 {fields.map(([key,title,attr])=><label key={key}>{title}<select value={filters[key]||''} onChange={e=>{clear();filter({...filters,[key]:e.target.value})}}><option value="">All</option>
 {[...new Set(rows.map(r=>r.person[attr]).filter(Boolean))].sort().map(v=><option key={v}>{v}</option>)}</select></label>)}
 <label>Email status<select value={filters.email||''} onChange={e=>{clear();filter({...filters,email:e.target.value})}}><option value="">All</option><option value="verified">Verified</option><option value="unchecked">Unverified</option><option value="missing">Unavailable</option><option value="invalid">Failed verification</option></select></label>
 <label>Google profile<select value={filters.google||''} onChange={e=>{clear();filter({...filters,google:e.target.value})}}>
  <option value="">All</option><option value="low">Below 4 stars</option><option value="few">Under 10 reviews</option>
  <option value="unknown">Rating unavailable</option><option value="unmatched">No match recorded · verify</option>
 </select></label>
 <label>Find leads<input type="search" value={query} onChange={e=>{clear();setQuery(e.target.value)}}/></label></div>
 <p>{filtered.length} listings · {selected.length} selected</p>
 {waiting.length>0&&<p><b>{waiting.length} awaiting review in these results</b> · {waiting.filter(b=>b.channels.main).length} phones · {waiting.filter(b=>b.channels.address).length} emails · {waiting.filter(b=>b.channels.checked==='valid').length} verified · {waiting.filter(b=>b.listed).length} owners · {waiting.filter(b=>b.channels.ownerPhone).length} direct lines · {waiting.filter(b=>b.channels.ownerEmail).length} owner emails</p>}
 {suggested.length>0&&<div><button className="so-primary" disabled={busy} onClick={previewSplit}>
 {state==='review'?'Review suggested leads':'Preview suggested split'} · {suggested.length}</button>
 {ids.length>suggested.length&&<small>Only {suggested.length} of {ids.length} selected leads match current suggestions.</small>}</div>}
 <button type="button" onClick={()=>{clear();filter({});setCoverage('');setQuery('')}}>Reset filters</button>
 <button disabled={!eligible.length} onClick={()=>{setPreview(null);setIds(eligible.map(r=>r.id))}}>Select all eligible results</button> <button onClick={clear}>Clear</button>
  {selected.length>0&&<section className="sales-desk-card so-selection"><h2>{selected.length} selected</h2>
 {managed&&<div className="prospect-fields">
 <label>Live campaign<select value={campaign} onChange={e=>{chooseCampaign(e.target.value);setPreview(null)}}><option value="">Choose a campaign</option>{liveCampaigns.map(c=><option key={c.id} value={c.id}>{c.spec.title} · {c.spec.city}</option>)}</select></label>
 <label>Fit or transfer reason<input maxLength={500} value={reason} onChange={e=>{explain(e.target.value);setPreview(null)}}/></label></div>}
 {!ownerMode&&<button onClick={()=>review('research')}>Prepare briefs</button>}
 <button onClick={()=>review('approve')} disabled={!selected.every(r=>(managed?r.state==='review':['review','hold'].includes(r.state))&&!r.restriction)}>Approve selected</button>
 {!ownerMode&&<button disabled={selected.some(r=>r.owner)} onClick={()=>review('suppress')}>Suppress selected</button>}
 {selected.every(r=>['assigned','ready'].includes(r.state))&&<><h3>Split by agent</h3>
 {!agents.length&&<p>No active agents. Invite an agent in Team first.</p>}
 <div className="prospect-fields">{agents.map(a=><label key={a.agent_id}>{a.agent_name} · {a.assigned} assigned<input type="number" min="0" max={selected.length} value={counts[a.agent_id]||''} onChange={e=>{setPreview(null);setCounts({...counts,[a.agent_id]:e.target.value})}}/></label>)}</div>
 <button disabled={!selected.every(r=>r.state==='ready'&&!r.restriction)} onClick={()=>review('assign')}>Review assignment</button>
 <button disabled={!selected.every(r=>r.state==='assigned')} onClick={()=>review('reassign')}>Review reassignment</button></>}
 </section>}
  {preview&&<section className="sales-desk-card" id="sales-review-changes" role="region" aria-label="Review changes"><h2>Confirm {preview.action} · {preview.items.length}</h2>
 <p>{preview.action==='import'?'Rows will stay private until approved and assigned.':preview.action==='reassign'?'Open tasks assigned to the previous agent will move with the contact.':'Check this list before confirming.'}</p>
 {managed&&strategy&&['assign','approve','reassign'].includes(preview.action)&&<p>{strategy.spec.title} · {reason}</p>}
 {preview.action==='approve'&&<p>No leads will be assigned yet.</p>}
 {preview.action==='assign'&&<p>{agents.map(a=>[a.agent_name,preview.items.filter(x=>x.agent===a.agent_id).length]).filter(([,n])=>n).map(([name,n])=>name+' · '+n).join(' / ')}. To change the split, cancel and enter agent counts above.</p>}
 <div className="prospect-preview">{preview.items.map((x,i)=><p key={i}>{i+1}. {x.company||x.name||(nameOf(selected.find(r=>r.id===x.id)||{person:{}})||x.id)} {x.agent&&' → '+who(x.agent)} {x.source_url&&link(x.source_url,x.source+' · '+x.source_date)}</p>)}</div>
 <button disabled={busy} onClick={()=>submit(preview)}>Confirm {preview.action}</button> <button disabled={busy} onClick={()=>setPreview(null)}>Cancel</button></section>}
 
 {filtered.length===0&&<p>No leads in this view. Change the status or filters to see more.</p>}
 {filtered.slice(page*20,page*20+20).map(r=><div className="prospect-row" key={r.id}>
 <label><input type="checkbox" disabled={r.archived||['duplicate','blocked'].includes(r.state)} checked={ids.includes(r.id)} onChange={e=>{setPreview(null);setIds(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}}/> <strong>{nameOf(r)}</strong> · {r.archived?'Archived':labels[r.state]} {r.owner&&' · '+who(r.owner)}</label>
 <span className="so-status">{r.person.city} · {r.person.industry} · {r.restriction||r.intel?.state||"Not researched"}</span>
 <small>Google · {r.person.listing_rating? r.person.listing_rating+' ★':'Rating unavailable'} · {r.person.listing_reviews!=null&&r.person.listing_reviews!==''?r.person.listing_reviews+' reviews':r.person.place_id?'Place ID saved':'Check listing'}</small>
 {managed&&supply&&<small>{supply.campaigns.find(c=>c.id===supply.stock.find(p=>p.id===r.id)?.campaign)?.spec.title}</small>}
 <ResearchPreview row={r}/>
 {managed&&['hold','review'].includes(r.state)&&<details><summary>{r.state==='hold'?'Resolve hold':'Place on hold'}</summary>
 <p>{r.person.hold_reason}</p><form onSubmit={e=>reviewHold(e,r)}>
 <label>Review note<input name="note" maxLength={500} required/></label>
 <button disabled={busy}>{r.state==='hold'?'Return to review':'Confirm hold'}</button></form></details>}
 <details><summary>Evidence and history</summary><small>Prospect ID · {r.id}</small><ProspectEvidence person={r.person} evidence={r.evidence} intel={r.intel}/>
 {(r.history||[]).map((h,i)=><p key={i}>{new Date(h.at).toLocaleString()} · {h.action} {h.note||h.reason} {h.action==='contribute'&&who(h.actor)} {h.from&&who(h.from)} {h.to&&' → '+who(h.to)}</p>)}</details>
 </div>)}
 {filtered.length>20&&<div><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> {page+1} / {Math.ceil(filtered.length/20)} <button disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(page+1)}>Next</button></div>}
 </section>
 {!ownerMode&&<details className="so-more"><summary>Import, research &amp; enrichment</summary>
  <SalesApify org={org} invoke={invoke} onImport={(items,label,requestId)=>submit({org,request_id:requestId,action:'import',items,label})}/>
 <section className="sales-desk-card"><h2>Private lead pool</h2>
 <p>New listings stay here until reviewed and assigned. </p>
 <details ><summary>Upload leads or add evidence</summary>
 <div className="prospect-fields">
 <label>Action<select value={mode} onChange={e=>{setMode(e.target.value);setPreview(null);setSource('Apify')}}><option value="import">Stage a new batch</option><option value="enrich">Enrich selected leads</option></select></label>
 <label>Source<select value={source} onChange={e=>setSource(e.target.value)}>{['Apify','License','Permit','Anka','Other',...(mode==='enrich'?['Hunter']:[])].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Industry<select value={industry} onChange={e=>setIndustry(e.target.value)}><option>HVAC</option><option>U.S. Real Estate</option></select></label>
 <label>CSV or Excel<input type="file" accept=".csv,.xlsx" onChange={e=>{read(e.target.files[0]);e.target.value=''}}/></label>
 {sheets.length>1&&<label>Sheet<select value={tab} onChange={e=>setTab(+e.target.value)}>{sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select></label>}
 <label>Batch name<input value={label} maxLength={120} onChange={e=>setLabel(e.target.value)}/></label>
 <label>Default source URL<input type="url" value={url} onChange={e=>setUrl(e.target.value)}/></label>
 <label>Observed on<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
 </div>
 <p>Up to 1,000 rows. Include company or name, plus phone, email, website, license or place_id. Use source_url and source_date (YYYY-MM-DD) per row or set defaults. For enrichment include a matching key. Hunter results require prospect_id and verification_source for verified_email.</p>
 <button disabled={busy||!sheets.length} onClick={()=>review(mode)}>Preview file</button>
 </details></section>
 {batch&&rows.length>0&&<SalesOwnerResearch key={batch} org={org} batch={batch} rows={rows} selected={selected}/>}
  <HunterSetup org={org} selected={selected} estimate={estimate} onSaved={()=>{clear();reload(v=>v+1)}}/>
 </details>}
 </div>
}

function ResearchPreview({row}){
 const b=prepareBrief({details:{...row.person,prospect_sources:row.evidence},intel:row.intel}),c=b.channels,r=row.intel?.report
 return <div className="prospect-evidence">
 <p><b>{c.main||'Phone unavailable'}</b> · {c.address|| (c.invalid?'Invalid email':'Email unavailable')} {c.address&&(c.checked==='valid'?'· Verified':'· '+(c.checked||'Unverified'))} {link(c.url,'Source')}</p>
 <p>{b.conflict?'Owner conflict':b.listed?'Owner · '+b.listed:'Owner unconfirmed'} {link(b.ownerURL,'Evidence')}
 {c.ownerPhone&&<> · {c.ownerPhone} {link(r.ownerPhone.url,'Direct line')}</>}
 {c.ownerEmail&&<> · {c.ownerEmail} {link(r.ownerEmail.url,'Owner email')}</>}</p>
 {row.intel&&<details><summary>{row.intel.state} · {b.audit.status} · {b.service}</summary>
 {r?.site&&<p>{link(r.site,'Business website')} · {r.pages?.length||0} matched pages</p>}
 {b.quote&&<p>{link(b.url,b.quote)}</p>}
 <p>{b.angle}</p><p>{b.opener}</p>
 {b.audit.backups.map(q=><p key={q}>{q}</p>)}
 {!r?.refresh_failed&&r?.signals?.map(s=><p key={s.label}>{link(s.url,s.label)} · {s.quote}</p>)}
 <small>{r?.reason} {r?.emailReview} {r?.aiReview}</small></details>}
 </div>
}

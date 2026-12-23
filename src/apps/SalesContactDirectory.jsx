import {MoveContacts,InactiveContacts} from './SalesInactive.jsx'
import {sourceLabel} from '../data/salesFocus.js'
import CustomerRelationships from './SalesCustomerRelationships.jsx'
import {contactFields,contactPreview,runContactImport} from '../data/salesContactImport'
import {useEffect,useMemo,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {parseSalesCsv} from '../data/salesCsv'
import {workbookTabs} from '../data/salesWorkbook'
import './salesContactDirectory.css'

const empty={sectors:[],people:{},owners:{},creators:{},agents:[],rows:[],total:0,matched:0}
const perPage=30
export function ContactUpload({org,manager,onChange,businesses=[],initialCampaign='',initialBusiness='',expanded=false }){
 const [campaign,setCampaign]=useState(initialCampaign),[scope,setScope]=useState(initialBusiness)
 const [source,setSource]=useState(''),[filename,setFilename]=useState('')
 const business=scope||(businesses.length===1?businesses[0].id:'')
 const [sheets,setSheets]=useState([]),[tab,setTab]=useState(0),[industry,setIndustry]=useState('')
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
 const [overrides,setOverrides]=useState({}),[progress,setProgress]=useState(null)
 const run=useRef(0)
 useEffect(()=>()=>{run.current++},[org])
 const sheet=sheets[tab]
 const preview=useMemo(()=>contactPreview(sheet?.rows||[],industry,overrides),[sheet,industry,overrides])
 const {items,headers,mapping,ambiguous,held}=preview
 const tagged=expanded||!!campaign.trim()||items.some(i=>i.entry.campaign)
 const incomplete=tagged&&(!businesses.some(b=>b.id===business)||(!campaign.trim()&&items.some(i=>!i.entry.campaign)))
 const blocked=busy||!!progress
 function selectTab(index){
  setTab(index);setOverrides({});setProgress(null);setError('');setMessage('')
 }
 function clear(){
  setSheets([]);selectTab(0)
 }
 async function read(file){
  clear()
  if(!file)return
  setFilename(file.name);setBusy(true)
  try{
   if(file.size>5*1024*1024)throw Error('Choose a file under 5 MB.')
   const tabs=/\.xlsx$/i.test(file.name)?workbookTabs(new Uint8Array(await file.arrayBuffer())).map(t=>({name:t.name,rows:t.read()})):[{name:file.name,rows:parseSalesCsv(await file.text())}]
   if(!tabs.length)throw Error('No readable sheet. Save the contact tab as CSV and try again.')
   setSheets(tabs)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 async function upload(){
  if(busy||progress?.uncertain||incomplete||preview.error||!items.length)return
  const id=++run.current
  const current=()=>run.current===id
  setBusy(true);setError('');setMessage('')
  try{
   const result=await runContactImport(tagged?items.map(({row,entry})=>({row,entry:{...entry,
     campaign:campaign.trim()||entry.campaign,source:source.trim()||sourceLabel(entry.source||'Spreadsheet'),
     sheet:filename===sheet.name?filename:filename+' / '+sheet.name,row}})):items,
    entries=>supabase.rpc('sales_sheet_intake',{org,business:tagged?business:null,entries}),
    state=>{if(current())setProgress(state)},progress,current)
   if(!current())return
   if(result.error){
    setProgress(result)
    setError(result.error)
   }else{
    clear()
    setMessage(result.added+(tagged?' campaign entries linked':manager?' added as unassigned':' added to your contacts')+' · '+result.noted+' existing contacts with notes added · '+result.skipped+' skipped · '+held.length+' held for review. '+result.reasons.map(s=>'Row '+s.row+' · '+s.reason).join(' / '))
   }
   if(result.added||result.noted||result.uncertain)onChange()
  }finally{if(current())setBusy(false)}
 }
 return <details open={expanded} className="scd-upload"><summary>Upload contacts</summary>
 <p>Upload CSV or Excel with a phone or email. New contacts need a name or company. Existing matches receive only new notes. Repeated notes are skipped. {manager?'New contacts stay unassigned until you select an agent.':'New contacts are assigned to you.'}</p>
 <label>Campaign <input value={campaign} onChange={e=>setCampaign(e.target.value)} disabled={blocked} maxLength={100} placeholder="e.g. HVAC hiring"/></label>
 {tagged&&<><label>Business<select value={business} disabled={blocked} onChange={e=>setScope(e.target.value)}><option value="">Choose a business</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label>Shared source<input disabled={blocked} maxLength={200} value={source} placeholder="Use sheet source or Spreadsheet" onChange={e=>setSource(e.target.value)}/></label>
 <p>Matching companies and channels keep their owner. Conflicts stay out of the import. A campaign typed here overrides the sheet column.</p>
 {incomplete&&<p role="alert">{businesses.length?'Select a business and supply a campaign for every row.':'No campaign business available. Check access or reload.'}</p>}</>}
 <label>Default industry <input disabled={blocked} list="sales-contact-industries" maxLength={80} placeholder="Uncategorized" value={industry} onChange={e=>setIndustry(e.target.value)}/></label>
 <label>Contact file <input type="file" accept=".csv,.xlsx" disabled={blocked} onChange={e=>{read(e.target.files[0]);e.target.value=''}}/></label>
 {sheets.length>1&&<label>Sheet <select disabled={blocked} value={tab} onChange={e=>selectTab(Number(e.target.value))}>{sheets.map((s,i)=><option value={i} key={i}>{s.name}</option>)}</select></label>}
 {sheet&&<>
  <p>{preview.count} rows in {sheet.name} · {items.length} ready · {held.length} held</p>
   {!tagged&&items.some(i=>i.entry.role)&&<p role="alert">Enter a campaign to track openings separately. A regular import only stores roles in notes.</p>}
   {tagged&&items.length>0&&<details><summary>Preview campaign rows</summary>{items.map(({entry:e,row})=><p key={row}>Row {row} · {e.company||e.name} · {campaign.trim()||e.campaign} · {e.role||'General'} · {e.location} · {e.posted}</p>)}</details>}
  {preview.error&&<p role="alert">{preview.error}</p>}
  {headers.length>0&&preview.count>0&&preview.count<=1000&&<details key={tab} open={!!preview.error}>
   <summary>Review column matches</summary>
   <div className="scd-mapping">{Object.entries(contactFields).map(([key,[label]])=>
    <label key={key}>{label}
     <select disabled={blocked} value={ambiguous.includes(key)?-2:mapping[key]} onChange={e=>setOverrides({...overrides,[key]:Number(e.target.value)})}>
      {ambiguous.includes(key)&&<option value={-2} disabled>Choose column</option>}
      {key==='sheet_note'&&<option value={-3}>All recognized notes columns</option>}
      <option value={-1}>Ignore</option>
      {headers.map((h,i)=><option key={i} value={i}>{i+1}. {h||'Untitled'}</option>)}
     </select>
    </label>)}</div>
  </details>}
  {!preview.error&&<>
   {mapping.name<0&&mapping.company>=0&&<p>Company names fill in for missing names.</p>}
   {!!held.length&&<details><summary>{held.length} held for review · excluded from import</summary>
    <ul>{held.map(h=><li key={h.row}>Row {h.row} · {h.reason}</li>)}</ul>
   </details>}
   {items.some(i=>i.entry.sheet_note)&&<details><summary>Preview notes · {items.filter(i=>i.entry.sheet_note).length} rows</summary>
    {items.filter(i=>i.entry.sheet_note).slice(0,5).map(i=><p key={i.row} style={{whiteSpace:'pre-wrap'}}>Row {i.row} · {i.entry.sheet_note}</p>)}</details>}
   {progress&&<p role="status">{progress.next} of {items.length} checked · {progress.added} added · {progress.noted||0} notes appended · {progress.skipped} skipped</p>}
   {busy&&<progress aria-label="Contact import" max={items.length||1} value={progress?.next||0}/>}
   {!progress?.uncertain&&<button type="button" disabled={busy||incomplete||!items.length} onClick={upload}>
    {busy?'Importing…':progress?'Resume import':'Import '+items.length+(tagged?' campaign rows':items.length===1?' contact':' contacts')}
   </button>}
   {!busy&&progress&&<button type="button" onClick={clear}>Clear file</button>}
  </>}
 </>}
 {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}</details>
}

export default function SalesContactDirectory({org,manager,revision,onChange,onOpen,businesses,initialOwner=''}){
 const [candidate,review]=useState(null)
 const [industry,S]=useState(''),[owner,O]=useState(initialOwner),[creator,C]=useState(''),[page,P]=useState(0)
 const [snapshot,D]=useState(null),[error,E]=useState(''),[notice,N]=useState(''),[busy,B]=useState(false)
 const [ids,I]=useState([]),[agent,A]=useState(''),[retry,R]=useState(0)
 useEffect(()=>{
  let live=true;D(null);E('')
  supabase.rpc('sales_contact_directory',{org,industry,owner_filter:owner,creator_filter:creator,page_num:page}).then(({data,error})=>{
   if(!live)return
   if(error)E(error.message);else if(data&&page>0&&page*perPage>=data.matched)P(Math.max(0,Math.ceil(data.matched/perPage)-1));else D(data)
  })
  return ()=>{live=false}
 },[org,revision,retry,page,industry,owner,creator])
 const d=snapshot||empty
 const label=k=>k==='unassigned'?'Unassigned':k==='unknown'?'Unknown creator':d.people[k]||d.agents.find(a=>a.id===k)?.label||'Former team member'
 const people=manager?[...new Set([...Object.keys(d.owners),...Object.keys(d.creators),...d.agents.map(a=>a.id)])].filter(k=>!['unassigned','unknown'].includes(k)).sort((a,b)=>label(a).localeCompare(label(b))):[]
 const groups=[...new Set(['HVAC','U.S. Real Estate',...d.sectors.map(s=>s.key)])]
 const count=k=>d.sectors.find(s=>s.key===k)?.count||0
 const available=d.rows.filter(r=>!r.owner_id).map(r=>r.id)
 const pageChecked=available.length>0&&available.every(id=>ids.includes(id))
 function filter(set,value){set(value);P(0);I([]);N('')}
 function toggle(items,remove){I(prev=>remove?prev.filter(id=>!items.includes(id)):[...new Set([...prev,...items])].slice(0,1000))}
 async function assign(){
  const target=d.agents.find(a=>a.id===agent)
  if(!target||busy||!ids.length||!window.confirm('Assign '+ids.length+' unassigned contacts to '+target.label+'?'))return
  B(true);E('');N('')
  const {data,error}=await supabase.rpc('sales_assign_unassigned',{org,ids,agent})
  if(error)E(error.message)
  else{N(data+(data===1?' contact':' contacts')+' assigned to '+target.label+'.');I([]);onChange()}
  B(false)
 }
 return <section className="scd sales-desk-card" aria-label="Organized contact directory"><h2>{manager?'Team contact directory':'My contact directory'}</h2>
 <p>{manager?'See who added each contact and who is responsible for it now.':'Only contacts assigned to you appear here.'}</p>
 <InactiveContacts {...{org,manager,revision,onChange}}/>
 <datalist id="sales-contact-industries">{groups.map(k=><option key={k} value={k}/>)}</datalist>
 <CustomerRelationships key={org} {...{org,manager,revision}} contact={candidate} clearContact={()=>review(null)}/>
 <ContactUpload businesses={businesses} key={org} org={org} manager={manager} onChange={onChange}/>
 <h3>Industry</h3><div className="scd-chips"><button aria-pressed={!industry} onClick={()=>filter(S,'')}>All industries <b>{snapshot?d.total:'…'}</b></button>{groups.map(k=><button key={k} aria-pressed={industry===k} onClick={()=>filter(S,k)}>{k} <b>{snapshot?count(k):'…'}</b></button>)}</div>
 {manager&&<><div className="scd-controls"><label>Assigned to<select aria-label="Assigned to" value={owner} onChange={e=>filter(O,e.target.value)}><option value="">Everyone</option><option value="unassigned">Unassigned ({d.owners.unassigned||0})</option>{people.map(k=><option key={k} value={k}>{label(k)} ({d.owners[k]||0})</option>)}</select></label>
 <label>Added by<select aria-label="Added by" value={creator} onChange={e=>filter(C,e.target.value)}><option value="">Everyone</option>{people.map(k=><option key={k} value={k}>{label(k)} ({d.creators[k]||0})</option>)}{d.creators.unknown>0&&<option value="unknown">Unknown creator ({d.creators.unknown})</option>}</select></label></div>
 <details><summary>Contact totals by team member</summary><table><thead><tr><th>Team member</th><th>Added</th><th>Assigned</th></tr></thead><tbody>{people.map(k=><tr key={k}><td>{label(k)}</td><td>{d.creators[k]||0}</td><td>{d.owners[k]||0}</td></tr>)}</tbody></table></details>
 <div className="scd-assign"><button onClick={()=>filter(O,'unassigned')}>View unassigned ({d.owners.unassigned||0})</button>
 <label><input type="checkbox" checked={pageChecked} disabled={!available.length||busy} onChange={()=>toggle(available,pageChecked)}/> Select unassigned on this page</label>
 {owner==='unassigned'&&d.batch_ids?.length>0&&<button disabled={busy} onClick={()=>I(d.batch_ids)}>Select {d.batch_ids.length} matching unassigned contacts</button>}
 <label>Assign selected to<select aria-label="Assign selected to" value={agent} onChange={e=>A(e.target.value)}><option value="">Choose an active agent</option>{d.agents.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
 <button disabled={busy||!ids.length||!agent||!snapshot} onClick={assign}>Assign selected ({ids.length})</button>{ids.length>0&&<button onClick={()=>I([])}>Clear selection</button>}</div></>}
 {error&&<p role="alert">{error} <button onClick={()=>R(n=>n+1)}>Refresh contacts</button></p>}{notice&&<p role="status">{notice}</p>}
 {!snapshot&&!error?<p>Loading contacts…</p>:snapshot&&<><p>{d.matched} {d.matched===1?'contact':'contacts'} in this view</p>
 <MoveContacts rows={d.rows} org={org} disabled={busy} onChange={()=>{I([]);N('Moved to inactive.');onChange()}}/>
 {d.rows.length===0?<p>No contacts match these filters.</p>:<ul className="scd-list">{d.rows.map(r=><li key={r.id}>{manager&&!r.owner_id&&<input type="checkbox" aria-label={'Select '+r.name} checked={ids.includes(r.id)} onChange={e=>toggle([r.id],!e.target.checked)}/>}<div><button onClick={()=>onOpen(r)}>{r.name}</button><p>{[r.details?.company_name,r.sector,r.details?.main_phone||r.details?.phone,r.details?.verified_email].filter(Boolean).join(' · ')}</p><small>Added by {label(r.creator_key)} · Assigned to {label(r.owner_key)}</small><MoveContacts single rows={[r]} org={org} disabled={busy} onChange={()=>{I([]);N('Moved to inactive.');onChange()}}/>{manager&&<div><button onClick={()=>review(r)}>Review business assignment</button></div>}</div></li>)}</ul>}
 {d.matched>perPage&&<nav aria-label="Directory pages"><button disabled={!page} onClick={()=>P(page-1)}>Previous</button> Page {page+1} of {Math.ceil(d.matched/perPage)} <button disabled={(page+1)*perPage>=d.matched} onClick={()=>P(page+1)}>Next</button></nav>}</>}
 </section>
}

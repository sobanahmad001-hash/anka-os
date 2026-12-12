import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {parseSalesCsv} from '../data/salesCsv'
import {workbookTabs} from '../data/salesWorkbook'
import './salesContactDirectory.css'

const empty={sectors:[],people:{},owners:{},creators:{},agents:[],rows:[],total:0,matched:0}
const perPage=30
export function ContactUpload({org,manager,onChange}){
 const [sheets,setSheets]=useState([]),[tab,setTab]=useState(0),[industry,setIndustry]=useState('')
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
 async function read(file){
  setError('');setMessage('');setSheets([]);setTab(0)
  if(!file)return
  setBusy(true)
  try{
   if(file.size>5*1024*1024)throw Error('Choose a file under 5 MB.')
   setSheets(/\.xlsx$/i.test(file.name)?workbookTabs(new Uint8Array(await file.arrayBuffer())).map(t=>({name:t.name,rows:t.read()})):[{name:file.name,rows:parseSalesCsv(await file.text())}])
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const rows=sheets[tab]?.rows||[],keys=(rows[0]||[]).map(x=>String(x).trim().toLowerCase())
 const valid=keys.includes('name')&&(keys.includes('email')||keys.includes('phone'))
 const filled=rows.slice(1).filter(r=>r.some(v=>String(v??'').trim()))
 async function upload(){
  if(busy||!valid||!filled.length||filled.length>1000)return
  setBusy(true);setError('');setMessage('')
  try{
   const entries=filled.map(r=>Object.fromEntries(keys.map((k,i)=>[k,String(r[i]??'').trim()]))).map(r=>({...r,industry:r.industry||industry}))
   const {data,error}=await supabase.rpc('sales_contact_intake',{org,entries})
   if(error)throw error
   setMessage(data.added+' added '+(manager?'as unassigned':'to your contacts')+' · '+data.skipped+' existing or restricted rows skipped.');setSheets([]);onChange()
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <details className="scd-upload"><summary>Upload contacts</summary><p>Use CSV or Excel with Name and Email or Phone. Company and Industry are optional. {manager?'New contacts stay unassigned until you select an agent.':'New contacts are assigned to you.'}</p>
 <label>Default industry <input list="sales-contact-industries" maxLength={80} placeholder="Uncategorized" value={industry} onChange={e=>setIndustry(e.target.value)}/></label>
 <label>Contact file <input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e=>{read(e.target.files[0]);e.target.value=''}}/></label>
 {sheets.length>1&&<label>Sheet <select value={tab} onChange={e=>setTab(Number(e.target.value))}>{sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select></label>}
 {sheets.length>0&&<p>{filled.length} rows in {sheets[tab].name}. {!valid?'Include Name and either Email or Phone.':filled.length>1000?'Split into batches of 1,000 or fewer.':''} <button type="button" disabled={busy||!valid||!filled.length||filled.length>1000} onClick={upload}>Import {filled.length} {filled.length===1?'contact':'contacts'}</button></p>}
 {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}</details>
}

export default function SalesContactDirectory({org,manager,revision,onChange,onOpen,onStartCalling,initialOwner=''}){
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
 const callingContext={contacts:d.rows,label:[industry||'All industries',owner?'Assigned: '+label(owner):'',creator?'Added by: '+label(creator):'','Directory page '+(page+1)].filter(Boolean).join(' · ')}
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
 <datalist id="sales-contact-industries">{groups.map(k=><option key={k} value={k}/>)}</datalist>
 <ContactUpload org={org} manager={manager} onChange={onChange}/>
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
 {onStartCalling&&d.rows.length>0&&<button type="button" disabled={busy} onClick={()=>onStartCalling(d.rows[0],callingContext)}>Open call queue for this page ({d.rows.length})</button>}
 {d.rows.length===0?<p>No contacts match these filters.</p>:<ul className="scd-list">{d.rows.map(r=><li key={r.id}>{manager&&!r.owner_id&&<input type="checkbox" aria-label={'Select '+r.name} checked={ids.includes(r.id)} onChange={e=>toggle([r.id],!e.target.checked)}/>}<div><button onClick={()=>onOpen(r,callingContext)}>{r.name}</button><p>{[r.details?.company_name,r.sector,r.details?.phone].filter(Boolean).join(' · ')}</p><small>Added by {label(r.creator_key)} · Assigned to {label(r.owner_key)}</small></div></li>)}</ul>}
 {d.matched>perPage&&<nav aria-label="Directory pages"><button disabled={!page} onClick={()=>P(page-1)}>Previous</button> Page {page+1} of {Math.ceil(d.matched/perPage)} <button disabled={(page+1)*perPage>=d.matched} onClick={()=>P(page+1)}>Next</button></nav>}</>}
 </section>
}

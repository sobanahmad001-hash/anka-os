import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {parseSalesCsv} from '../data/salesCsv'
import {workbookTabs} from '../data/salesWorkbook'

export default function SalesAgentImport({org,onChange}){
 const [agents,setAgents]=useState([]),[agent,setAgent]=useState(''),[industry,setIndustry]=useState('U.S. Real Estate')
 const [sheets,setSheets]=useState([]),[tab,setTab]=useState(0),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0)
 useEffect(()=>{let active=true
  supabase.rpc('sales_agent_totals',{org}).then(({data,error})=>{if(active){setAgents(data||[]);if(error)setNotice(error.message)}})
  return ()=>{active=false}
 },[org,version])
 async function read(file){
  setSheets([]);setTab(0);setNotice('')
  if(!file)return
  setBusy(true)
  try{
   if(file.size>5*1024*1024)throw Error('Use a file smaller than 5 MB.')
   const list=file.name.toLowerCase().endsWith('.xlsx')?workbookTabs(new Uint8Array(await file.arrayBuffer())).map(sheet=>({name:sheet.name,rows:sheet.read()})):[{name:file.name,rows:parseSalesCsv(await file.text())}]
   setSheets(list)
  }catch(e){setNotice(e.message)}finally{setBusy(false)}
 }
 const rows=sheets[tab]?.rows||[]
 async function submit(){
  setBusy(true);setNotice('')
  try{
   const keys=rows[0].map(s=>String(s).trim().toLowerCase())
   if(!keys.includes('name')||(!keys.includes('email')&&!keys.includes('phone')))throw Error('Include a Name column and an Email or Phone column.')
   const entries=rows.slice(1).filter(row=>row.some(v=>String(v).trim())).map(row=>Object.fromEntries(['name','email','phone','company','industry'].map(k=>[k,String(row[keys.indexOf(k)]|| (k==='industry'?industry:'')).trim()])))
   if(entries.length<1||entries.length>1000)throw Error('Use 1 to 1,000 contacts per batch.')
   const {data,error}=agent?await supabase.rpc('sales_assigned_intake',{org,assignee:agent,entries}):await supabase.rpc('sales_contact_intake',{org,entries})
   if(error)throw error
   setNotice(data.added+(agent?' assigned, ':' added unassigned, ')+data.skipped+' duplicates skipped.');setSheets([]);setVersion(n=>n+1);onChange?.()
  }catch(e){setNotice(e.message)}finally{setBusy(false)}
 }
 return <section className="space-y-3"><h3>Agent contacts</h3>
 <table><thead><tr><th>Agent</th><th>Added by agent</th><th>Assigned contacts</th></tr></thead><tbody>{agents.map(a=><tr key={a.agent_id}><td>{a.agent_name}</td><td>{a.added}</td><td>{a.assigned}</td></tr>)}</tbody></table>
 <h4>Assign a batch</h4><p>Upload up to 1,000 contacts. Leave them unassigned or choose an agent. Include Name and Email or Phone. Company and Industry are optional.</p>
 <label>Assign to <select value={agent} onChange={e=>setAgent(e.target.value)}><option value="">Unassigned</option>{agents.map(a=><option key={a.agent_id} value={a.agent_id}>{a.agent_name}</option>)}</select></label>
 <label>Default industry <select value={industry} onChange={e=>setIndustry(e.target.value)}><option>U.S. Real Estate</option><option>HVAC</option></select></label>
 <label>Contact file <input disabled={busy} type="file" accept=".csv,.xlsx" onChange={e=>{read(e.target.files[0]);e.target.value=''}}/></label>
 {sheets.length>1&&<label>Sheet <select value={tab} onChange={e=>setTab(Number(e.target.value))}>{sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select></label>}
 {rows.length>1&&<button disabled={busy} onClick={submit}>Import {rows.length-1} rows {agent?'for selected agent':'as unassigned'}</button>}
 {notice&&<p role="status">{notice}</p>}</section>
}

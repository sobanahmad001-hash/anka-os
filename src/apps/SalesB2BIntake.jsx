import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {parseSalesCsv} from '../data/salesCsv'
import {pastedSheet,workbookTabs} from '../data/salesWorkbook'

const targets={contact_name:['contact name','full name','name','contact'],business:['company name','company','business name','business','organization'],website:['website','domain','company website','url'],email:['email','email address','work email'],phone:['phone','phone number','mobile','telephone'],industry:['industry','sector','vertical']}
const sectors=['HVAC','U.S. Real Estate']
function sector(value){
  if(/hvac|air conditioning|heating/i.test(value))return sectors[0]
  if(/real estate|realty|propert|brokerage/i.test(value))return sectors[1]
  return ''
}
async function research(org){
  const {data,error}=await supabase.from('sales_intake_research').select('request_id,company_id,record:sales_records!inner(organization_id,details,archived)').eq('state','pending').eq('record.organization_id',org).eq('record.archived',false).order('company_id').limit(50)
  if(error)throw error
  let done=0,review=0
  for(const job of data){
    const {website,industry}=job.record.details
    let state='review',message='Confirm a company website before research.'
    if(website){
      const response=await supabase.functions.invoke('sales-research',{body:{company:job.company_id,mode:'research',request_id:job.request_id,confirmed_site:website,playbook:industry==='HVAC'?'hvac':'real_estate'}})
      if(response.error){
        const detail=await response.error.context?.clone?.().json().catch(()=>null)
        return done+' researched. Remaining jobs pending. '+(detail?.error||response.error.message)
      }
      const result=response.data
      if(result.status==='reserved')continue
      if(result.status==='complete'){state='complete';message=result.result?.status||'Ready for review';done++}
      else {message=result.error||result.status||'Review required';review++}
    }
    const saved=await supabase.from('sales_intake_research').update({state,message}).eq('company_id',job.company_id)
    if(saved.error)throw saved.error
  }
  return done+' researched · '+review+' require review'
}
export default function SalesB2BIntake({org,onChange}){
  const [tabs,setTabs]=useState([]),[rows,setRows]=useState([]),[map,setMap]=useState([]),[batch,setBatch]=useState(''),[over,setOver]=useState({}),[paste,setPaste]=useState('')
  const [single,setSingle]=useState({contact_name:'',business:'',website:'',email:'',phone:'',industry:''})
  const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[page,setPage]=useState(0),[confirmed,setConfirmed]=useState(false)
  useEffect(()=>{
    if(!org)return
    let active=true, running=false
    async function resume(){
      if(running||document.visibilityState!=='visible')return
      running=true
      try{
        const {data,error}=await supabase.from('sales_intake_research').select('company_id,record:sales_records!inner(organization_id,archived)').eq('state','pending').eq('record.organization_id',org).eq('record.archived',false).limit(1)
        if(active&&!error&&data?.length){const result=await research(org);if(active)setNote(result)}
      }catch(e){if(active)setNote(e.message)}finally{running=false}
    }
    resume()
    const timer=setInterval(resume,15*60*1000)
    return ()=>{active=false;clearInterval(timer)}
  },[org])
  function load(data){
    if(data.length<2||data.length>5001)throw Error('Select a header and 1–5,000 contacts.')
    setRows(data);setPage(0);setOver({});setPreview(null);setConfirmed(false)
    setMap(data[0].map(h=>Object.keys(targets).find(k=>targets[k].includes(h.trim().toLowerCase()))||''))
  }
  async function act(fn){
    setBusy(true);setNote('')
    try{await fn()}catch(e){setNote(e.message)}finally{setBusy(false)}
  }
  function fields(row,i){
    const v={contact_name:'',business:'',website:'',email:'',phone:'',industry:''}
    map.forEach((k,j)=>{if(k)v[k]=(row[j]||'').trim()})
    if(v.website&&!v.website.includes('://'))v.website='https://'+v.website
    v.industry=over[i]??(sector(v.industry)||batch)
    return v
  }
  async function run(check){
    if(!map.includes('contact_name')||!map.includes('business')||new Set(map.filter(Boolean)).size!==map.filter(Boolean).length)throw Error('Map contact name and business, and assign each field only once.')
    const result=[]
    for(let i=1;i<rows.length;i++){
      if(!check&&preview[i-1]?.error){result.push(preview[i-1]);continue}
      const {data,error}=await supabase.rpc('sales_b2b_import',{org,...fields(rows[i],i),preview:check})
      result.push({status:error?.message||data.status,error:Boolean(error)})
    }
    setPreview(result)
    if(!check){onChange();setConfirmed(false);setNote('Import saved. '+await research(org))}
  }
  function invalidate(){setPreview(null);setConfirmed(false)}
  return <details><summary>Import B2B leads and research companies</summary><fieldset disabled={busy} className="space-y-3">
    <details><summary>Add one contact and business</summary>{Object.keys(targets).filter(k=>k!=='industry').map(k=><label key={k}>{targets[k][0]}<input value={single[k]} onChange={e=>setSingle({...single,[k]:e.target.value})}/></label>)}<label>Industry<select value={single.industry} onChange={e=>setSingle({...single,industry:e.target.value})}><option value="">Select industry</option>{sectors.map(s=><option key={s}>{s}</option>)}</select></label><button onClick={()=>act(()=>{setTabs([]);load([Object.keys(targets).map(k=>targets[k][0]),Object.keys(targets).map(k=>single[k])])})}>Review contact</button></details>
    <label>Excel or CSV file<input type="file" accept=".xlsx,.csv" onChange={e=>{const file=e.target.files[0];act(async()=>{invalidate();setRows([]);setTabs([]);if(!file)return;if(file.size>5*1024*1024)throw Error('Choose a file under 5 MB.');if(/\.xlsx$/i.test(file.name)){const sheets=workbookTabs(new Uint8Array(await file.arrayBuffer()));if(!sheets.length)throw Error('No readable worksheets.');setTabs(sheets);load(sheets[0].read())}else load(parseSalesCsv(await file.text()))})}}/></label>
    {tabs.length>1&&<label>Worksheet<select onChange={e=>act(()=>load(tabs[Number(e.target.value)].read()))}>{tabs.map((t,i)=><option key={i} value={i}>{t.name}</option>)}</select></label>}
    <label>Paste cells from Google Sheets<textarea value={paste} onChange={e=>setPaste(e.target.value)}/></label>
    <button disabled={!paste.trim()} onClick={()=>act(()=>{setTabs([]);load(pastedSheet(paste))})}>Read pasted sheet</button>
    {rows.length>0&&<><label>Default industry<select value={batch} onChange={e=>{setBatch(e.target.value);invalidate()}}><option value="">Select industry</option>{sectors.map(s=><option key={s}>{s}</option>)}</select></label>
    <div>{rows[0].map((h,i)=><label key={i}>{h}<select value={map[i]} onChange={e=>{setMap(map.map((v,j)=>i===j?e.target.value:v));invalidate()}}><option value="">Skip</option>{Object.keys(targets).map(k=><option key={k} value={k}>{targets[k][0]}</option>)}</select></label>)}</div>
    <table><thead><tr><th>Contact</th><th>Business</th><th>Website</th><th>Industry</th><th>Result</th></tr></thead><tbody>{rows.slice(1+page*25,26+page*25).map((r,j)=>{const i=1+page*25+j,v=fields(r,i);return <tr key={i}><td>{v.contact_name}</td><td>{v.business}</td><td>{v.website}</td><td><select aria-label={'Industry for row '+(i+1)} value={v.industry} onChange={e=>{setOver({...over,[i]:e.target.value});invalidate()}}><option value="">Choose</option>{sectors.map(s=><option key={s}>{s}</option>)}</select></td><td>{preview?.[i-1]?.status}</td></tr>})}</tbody></table>
    <button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><button disabled={(page+1)*25>=rows.length-1} onClick={()=>setPage(page+1)}>Next</button>
    <button onClick={()=>act(()=>run(true))}>Check all {rows.length-1} rows</button>
    {preview&&<><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the company identities, industries and websites for research.</label><p>Research uses Sol once per company, up to $0.25 per request and $2 per organization per UTC day. Remaining companies stay pending when the budget is reached.</p><button disabled={!confirmed} onClick={()=>act(()=>run(false))}>Import valid rows and research</button></>}</>}
    <button onClick={()=>act(async()=>setNote(await research(org)))}>Resume pending company research</button>
    </fieldset><p role="status">{busy?'Processing…':note}</p></details>
}
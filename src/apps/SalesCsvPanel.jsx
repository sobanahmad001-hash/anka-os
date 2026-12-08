import {useState} from 'react'
import {parseSalesCsv,salesCsv} from '../data/salesCsv'
import {supabase} from '../lib/supabase'

export default function SalesCsvPanel({org,kind,columns,allowImport,buildQuery,onChange}){
 const [rows,setRows]=useState([]),[mapping,setMapping]=useState([]),[fileKey,setFileKey]=useState('')
 const [results,setResults]=useState([]),[allowDuplicates,setAllowDuplicates]=useState(false)
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const choices=[['name','Name'],...columns,...(kind!=='company'?[['company_id','Company ID']]:[]),...(kind==='deal'?[['contact_id','Contact ID']]:[])]
 async function choose(file){
  setRows([]);setResults([]);setError('');setAllowDuplicates(false)
  if(!file)return
  try{
   if(file.size>5*1024*1024)throw Error('Choose a CSV under 5 MB.')
   const raw=await file.text(),parsed=parseSalesCsv(raw)
   if(parsed.length<2)throw Error('A header and at least one data row are required.')
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(kind+'\n'+raw))
   setFileKey(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''))
   setMapping(parsed[0].map(h=>choices.find(([k,label])=>[k,label].some(v=>v.toLowerCase()===h.trim().toLowerCase()))?.[0]||''))
   setRows(parsed)
  }catch(e){setError(e.message)}
 }
 async function run(){
  setError('');setBusy(true);const report=[]
  try{
   const chosen=mapping.filter(Boolean)
   if(!chosen.includes('name')||new Set(chosen).size!==chosen.length)throw Error('Map Name once and choose each target column only once.')
   for(let n=1;n<rows.length;n++){
    const values=Object.fromEntries(mapping.flatMap((k,i)=>k?[[k,rows[n][i]||'']]:[]))
    const {name,company_id,contact_id,...fields}=values
    let invalid=''
    for(const [k,label,type,options] of columns){
      if(!Object.hasOwn(fields,k)||fields[k]==='')continue
      const value=fields[k].trim()
      if(type==='checkbox'){
        if(!/^(true|false|yes|no|1|0)$/i.test(value)){invalid=label+' requires true or false';break}
        fields[k]=/^(true|yes|1)$/i.test(value)
      }else if(type==='number'){
        if(!Number.isFinite(Number(value))){invalid=label+' requires a number';break}
        fields[k]=Number(value)
      }else if(type==='dropdown'&&!options.includes(value)){invalid=label+' requires a configured choice';break}
      else if(type==='date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)){invalid=label+' requires a valid YYYY-MM-DD date';break}
    }
    if(invalid){report.push([n+1,'Rejected · '+invalid]);continue}
    if(!name.trim()||rows[n].length!==rows[0].length){report.push([n+1,'Rejected · missing name or incorrect column count']);continue}
    const {data,error}=await supabase.rpc('sales_import_row',{org,record_kind:kind,file_key:fileKey,row_number:n,record_name:name.trim(),fields,company:company_id||null,contact:contact_id||null,allow_duplicate:allowDuplicates})
    report.push([n+1,error?'Rejected · '+error.message:data.status])
   }
  }catch(e){setError(e.message)}finally{setResults(report);setBusy(false);onChange()}
 }
 async function exportRows(){
  setBusy(true);setError('')
  try{
   const out=[['Record ID','Name',...columns.map(c=>c[1])]]
   for(let start=0;;start+=500){
    const {data,error}=await buildQuery().order('id').range(start,start+499)
    if(error)throw error
    data.forEach(r=>out.push([r.id,r.name,...columns.map(([k])=>r.details[k])]))
    if(data.length<500)break
   }
   const url=URL.createObjectURL(new Blob(['\uFEFF',salesCsv(out)],{type:'text/csv;charset=utf-8'}))
   const a=document.createElement('a');a.href=url;a.download='sales-'+kind+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <details><summary>Import and export CSV</summary><fieldset disabled={busy} className="space-y-2"><button onClick={exportRows}>Export filtered records</button>
 {allowImport&&<><label>Import file<input type="file" accept=".csv,text/csv" onChange={e=>choose(e.target.files[0])}/></label>
 {rows.length>0&&<><p>{rows.length-1} rows · Preview of first five</p><div className="overflow-auto"><table><thead><tr>{rows[0].map((h,i)=><th key={i}>{h}<select aria-label={'Map column '+(i+1)} value={mapping[i]} onChange={e=>setMapping(mapping.map((v,j)=>j===i?e.target.value:v))}><option value="">Skip</option>{choices.map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></th>)}</tr></thead><tbody>{rows.slice(1,6).map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
 <label><input type="checkbox" checked={allowDuplicates} onChange={e=>setAllowDuplicates(e.target.checked)}/> Import possible duplicate names as separate records</label><button onClick={run}>Import mapped rows</button></>}
 </>}</fieldset>{busy&&<p role="status">Processing CSV…</p>}{error&&<p role="alert">{error}</p>}
 {results.length>0&&<details open><summary>Import results · {results.length} rows</summary><ol>{results.map(([n,status])=><li key={n}>Row {n} · {status}</li>)}</ol></details>}</details>
}

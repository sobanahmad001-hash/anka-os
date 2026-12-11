import SalesWebAudit from './SalesWebAudit.jsx'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

const labels={owner_evidence:'Owner evidence',founder_only:'Founder only',licensee_only:'License holder only',
 inconclusive:'Inconclusive',unreadable:'Site unreadable',missing_site:'Missing website',no_signal:'No ownership wording',
 pending:'Pending · check before retry',charge_unknown:'Charge unknown',failed:'Response error'}
const retryable=['failed','unreadable','missing_site','no_signal']
const money=n=>'$'+(Number(n)/1000000).toFixed(6)
const label=p=>p.person.company||p.person.name
export function SalesOwnerResearch({org,batch,rows,selected}){
 const [ledger,setLedger]=useState(null),[running,setRunning]=useState(false),[notice,setNotice]=useState('')
 const [filter,setFilter]=useState('all')
 const alive=useRef(true),stop=useRef(false),lock=useRef(false)
 async function refresh(){
  const {data,error}=await supabase.rpc('sales_owner_progress',{org,batch_id:batch})
  if(error||!data?.checks)throw Error('Could not load research progress.')
  if(alive.current)setLedger(data)
  return data
 }
 useEffect(()=>{
  alive.current=true
  refresh().catch(e=>{if(alive.current)setNotice(e.message)})
  return ()=>{alive.current=false;stop.current=true}
 },[org,batch])
 const candidates=rows.filter(r=>['ready','hold','review'].includes(r.state)&&!r.owner&&!r.archived)
 const current=(r,data=ledger)=>data?.checks.find(c=>c.prospect===r.id&&
   (c.same_subject||['charge_unknown','pending'].includes(c.outcome)))
 const todo=candidates.filter(r=>!current(r))
 const wanted=selected.length?todo.filter(r=>selected.some(s=>s.id===r.id)):todo
 const completed=candidates.filter(r=>current(r))
 const totals=completed.reduce((counts,r)=>{const key=current(r).outcome;counts[key]=(counts[key]||0)+1;return counts},{})
 async function run(list,retry=false){
  if(!list.length||lock.current||!ledger)return
  if(!window.confirm('Check '+list.length+' unassigned listings, including any on hold? Anka reads the listed sites and sends relevant excerpts to Sol. Up to $0.25 per request and $2 per organization per UTC day. No assignment or outreach.'))return
  lock.current=true;stop.current=false;setRunning(true)
  try{
   let state=await refresh()
   for(const row of list){
    if(stop.current||!alive.current)break
    const saved=current(row,state)
    if(saved&&(!retry||!retryable.includes(saved.outcome)))continue
    setNotice('Checking '+label(row)+'…')
    const {data,error}=await supabase.functions.invoke('sales-owner-research',{
     body:{prospect:row.id,revision:row.revision,retry:retry?saved?.id:undefined}
    })
    if(!alive.current)return
    state=await refresh()
    if(error||!data?.outcome)throw Error('Research paused. Check the provider or refresh progress before resuming.')
    if(data.outcome==='budget'){setNotice('Paused at the spending limit. Resume after the next UTC reset.');return}
    if(data.outcome==='changed'){setNotice('Lead changed. Reopen the batch to refresh.');return}
    if(['charge_unknown','pending','failed'].includes(data.outcome)){setNotice('Paused for review. Pending or unknown charges are never retried automatically.');return}
   }
   if(alive.current)setNotice(stop.current?'Paused. Saved results will be skipped on resume.':'Finished this selection. Review evidence below.')
  }catch(e){if(alive.current)setNotice(e.message)}
  finally{lock.current=false;if(alive.current)setRunning(false)}
 }
 return <section className="sales-desk-card">
  <h2>Owner research · Anka AI</h2>
  <p>Checks the listed business website and About pages. Evidence stays private for manager review. Founders and license holders are reported separately. Keep this tab open while running.</p>
  <p>For a deeper website check or public directory search, select one private listing below. This never reruns a batch.</p>
  {selected.length===1&&candidates.some(c=>c.id===selected[0].id)&&<SalesWebAudit key={selected[0].id+':'+selected[0].revision} prospect={selected[0]}/>}
  {ledger&&<>
   <p><strong>{completed.length} / {candidates.length} checked</strong> · {todo.length} remaining · {candidates.filter(r=>r.state==='hold').length} on hold</p>
   <p>Batch usage {money(ledger.actual)} · Unsettled reserves {money(ledger.unsettled)} · Today’s remaining Sales budget {money(ledger.remaining)}</p>
   <p>{Object.entries(totals).map(([key,count])=>labels[key]+' '+count).join(' · ')}</p>
   {running?<button onClick={()=>{stop.current=true;setNotice('Stopping after the current listing.')}}>Pause after this listing</button>:
    <button disabled={!wanted.length} onClick={()=>run(wanted)}>{completed.length?'Resume':'Start'} owner research · {wanted.length} {selected.length?'selected':'in batch'}</button>}
  </>}
  <button disabled={running} onClick={()=>refresh().then(()=>setNotice('Progress refreshed.')).catch(e=>setNotice(e.message))}>Refresh progress</button>
  <p role="status">{notice}</p>
  {completed.length>0&&<><label>Show outcomes <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All checks</option>{Object.keys(totals).map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
  <div className="prospect-preview">{completed.map(r=>{
   const c=current(r),ev=c.evidence
   if(filter!=='all'&&filter!==c.outcome)return null
   return <details key={c.id} className="prospect-row"><summary>{label(r)} · {labels[c.outcome]} {ev.name&&' · '+ev.name}</summary>
    {ev.quote&&<blockquote>“{ev.quote}” <a href={ev.url} target="_blank" rel="noreferrer">Source · {ev.date}</a></blockquote>}
    {ev.pages?.map(p=><p key={p.url}><a href={p.url} target="_blank" rel="noreferrer">{p.url}</a> · {p.date}</p>)}
    <small>{c.actual!=null?'Measured '+money(c.actual):c.reserved?'Unsettled · '+money(c.reserved)+' reserved':'No Sol charge'}</small>
    {retryable.includes(c.outcome)&&<button disabled={running} onClick={()=>run([r],true)}>Review and retry</button>}
   </details>
  })}</div></>}
 </section>
}

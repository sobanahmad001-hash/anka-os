import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {forecast,distribution,reviewQueue,campaignResults,sharedCapacity} from '../data/salesSupply.js'
import './salesSupply.css'

const dollars=n=>Number(n).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:3})
const fields={title:'Campaign name',service:'Service',goal:'Goal and expected results',audience:'Target customer',city:'City',region:'State code (optional)',sources:'Lead sources and approach',limits:'Outreach limits',budget:'Total budget in USD'}
const sectors=<><option>HVAC</option><option>U.S. Real Estate</option></>
const values=form=>Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]))
function LinkContact({c,rows,busy,change}){
 const [query,search]=useState('')
 const options=rows.filter(r=>!r.inactive&&!r.declined&&r.name.toLowerCase().includes(query.toLowerCase())).slice(0,40)
 return <details><summary>Link inbound or existing contact</summary>
 <p>Check territory and history first. Linking keeps the same owner, tasks and restrictions. No contact is added to the calling queue.</p>
 <form onSubmit={e=>{
  e.preventDefault()
  const v=values(e.currentTarget),row=options.find(r=>r.id===v.contact)
  if(row)change('link',c,{...v,owner:row.owner_id})
 }}>
 <fieldset disabled={busy}>
 <label>Find contact<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
 <label>Contact<select key={query} name="contact" required defaultValue=""><option value="">Choose contact</option>{options.map(r=><option key={r.id} value={r.id}>{r.name} · {r.details?.company_name||r.details?.city||'Review history'}</option>)}</select></label>
 <label>Source<select name="source"><option>Inbound</option><option>Recycled</option><option>Existing contact</option></select></label>
 <label>Service fit and territory evidence<input name="note" required maxLength="500"/></label></fieldset>
 <button disabled={busy}>Confirm campaign link</button></form></details>
}

function Proposal({businesses,c,change,busy}){
 const s=c?.spec||{}
 const [key]=useState(()=>crypto.randomUUID())
 return <form onSubmit={e=>{
  e.preventDefault()
  const spec=values(e.currentTarget)
  spec.region=spec.region.toUpperCase()
  change(c?'revise':'propose',c||{id:key},{spec})
 }}>
 <fieldset disabled={busy}>
 <label>Business<select name="pipeline" required defaultValue={s.pipeline||''}><option value="">Choose business</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label>Industry<select name="sector" defaultValue={s.sector}>{sectors}</select></label>
 {Object.entries(fields).map(([k,label])=><label key={k}>{label}<input name={k} required={k!=='region'} type={k==='budget'?'number':'text'} min="0" step="0.01" maxLength={k==='region'?2:500} defaultValue={s[k]}/></label>)}
 <label>Automated research<select name="automatic" defaultValue={s.automatic||'no'}><option value="no">Keep off</option><option value="yes">Request Apify within budget</option></select></label>
 </fieldset>
 <p>Approval is required before launch. Existing territory and provider limits still apply.</p>
 <button className="so-primary" disabled={busy}>Submit for owner approval</button></form>
}

export function Contribution({org}){
 const [busy,lock]=useState(false),[note,say]=useState('')
 async function save(e){
  e.preventDefault()
  const form=e.currentTarget,payload=values(form)
  lock(true);say('')
  try{
   const {error}=await supabase.rpc('sales_supply_change',{org,operation:'contribute',payload})
   if(error)throw error
   form.reset();say('Received for screening. Duplicates and restricted contacts stay out of the queue.')
  }catch(err){say(err.message||'Check your connection and retry.')}finally{lock(false)}
 }
 return <details className="sales-desk-card ss-supply"><summary>Submit optional research</summary>
 <p>Send a lead to the manager for review. You keep sourcing credit even if someone else gets the lead.</p>
 <form onSubmit={save}><fieldset disabled={busy}>
 {Object.entries({company:'Company',city:'City',region:'State code (optional)',phone:'Phone',url:'Evidence URL',note:'Why this company fits'}).map(([k,l])=><label key={k}>{l}<input required={k!=='region'} type={k==='url'?'url':'text'} name={k} maxLength={k==='region'?2:500}/></label>)}
 <label>Industry<select name="sector">{sectors}</select></label></fieldset>
 <button disabled={busy}>Send for review</button><p role="status">{note}</p></form></details>
}

async function read(name,args){
 const {data,error}=await supabase.rpc(name,args)
 if(error)throw error
 return data
}

export default function SalesSupply({org,version,plan,onData,refresh,open,navigate,selectBatch,submit,busy}){
 const [data,set]=useState(),[error,warn]=useState(''),[saving,lock]=useState(false),[note,say]=useState('')
 const [tab,choose]=useState('Strategy'),[preview,show]=useState(null),[limit,more]=useState(8)
 useEffect(()=>{
  let current=true
  warn('');show(null);set(null);onData(null)
  Promise.all([read('sales_supply',{org}),read('sales_daily_board',{org,focus:false}),read('sales_manager_ops',{company:org,days:1})])
  .then(([s,b,m])=>{
   if(!current)return
   if(!s?.campaigns||!b?.rows||!m?.team)throw Error('Refresh the lead workspace.')
   set({...s,board:b,ops:m});onData(s)
  }).catch(()=>{if(current)warn('Lead workspace unavailable. Check your connection and refresh.')})
  return ()=>{current=false}
 },[org,version,onData])
 async function change(operation,c,extra={}){
  if(saving)return
  lock(true);warn('');say('')
  try{
   const {error}=await supabase.rpc('sales_supply_change',{org,operation,payload:{id:c.id,revision:c.revision,...extra}})
   if(error)throw error
   say(({link:'Contact linked. Ownership unchanged.',propose:'Submitted for approval.',revise:'Revision sent.',approve:'Approved. The manager can now launch.',launch:'Campaign live.',pause:'Campaign paused.',return:'Sent back for changes.',cost:'Expense recorded.'})[operation])
   refresh()
  }catch(e){warn(e.code==='42501'?'You do not have permission for this step.':e.message||'Refresh to check before retrying.')}
  finally{lock(false)}
 }
 const feedback=<>{error&&<p role="alert">{error} <button onClick={refresh}>Refresh</button></p>}{note&&<p role="status">{note}</p>}</>
 if(!data)return <section className="sales-desk-card ss-supply">{error?feedback:'Loading strategy and supply…'}</section>
 const {board,ops,stock,campaigns,policies,businesses}=data
 const admin=data.role==='admin',live=campaigns.filter(c=>c.status==='live')
 const agents=plan.map(a=>{
  const member=ops.team.find(t=>t.id===a.id)
  const policy=policies.find(t=>t.id===a.id)
  return forecast({...a,...policy,eligible:!!member?.eligible,capacity:Math.min(member?.goal||Infinity,policy?.capacity??a.allowance),todayCalls:member?.today},board.rows)
 })
 const work=reviewQueue(board.rows||[],ops.queue||[])
 const byId=id=>agents.find(a=>a.id===id)?.label||'Team'
 return <section className="sales-desk-card ss-supply">
 <div className="ss-head"><h2>Lead operations</h2><button onClick={refresh} disabled={saving||busy}>Refresh</button></div>
 <div className="ss-counts">{[['For approval',campaigns.filter(c=>c.status==='pending').length],['To review',stock.filter(r=>r.state==='review').length],['On hold',stock.filter(r=>r.state==='hold').length],['Ready',stock.filter(r=>r.eligible).length]].map(([k,v])=><div key={k}><b>{v}</b>{k}</div>)}</div>
 <div className="ss-tabs">{['Strategy','Daily review','Supply','Results'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>{choose(t);show(null)}}>{t}</button>)}</div>
 {feedback}
 {tab==='Strategy'&&<>
 {!admin&&<details><summary>New campaign proposal</summary><Proposal {...{businesses,change,busy:saving}}/></details>}
 {!campaigns.length&&<p>{admin?'No proposals yet. The sales manager submits strategy and budget here.':'Propose a campaign to start allocating reviewed leads.'}</p>}
 {campaigns.map(c=><article key={c.id}><h3>{c.spec.title} · {c.status}</h3>
 <p>{businesses.find(b=>b.id===c.pipeline)?.name} · {c.spec.city} · {dollars(c.budget)} budget</p>
 <details open={c.status==='pending'}><summary>Strategy and approval history</summary>
 <dl>{Object.entries({...fields,sector:'Industry',automatic:'Automatic discovery'}).map(([k,label])=>c.spec[k]!==''&&<div key={k}><dt>{label}</dt><dd>{c.spec[k]}</dd></div>)}</dl>
 {c.history.map((ev,i)=><p key={i}>{new Date(ev.at).toLocaleString()} · {ev.action} {ev.amount&&dollars(ev.amount)} {ev.note}</p>)}</details>
 {admin&&c.status==='pending'&&<><button className="so-primary" disabled={saving} onClick={()=>change('approve',c)}>Approve strategy and budget</button>
 <form onSubmit={e=>{e.preventDefault();change('return',c,values(e.currentTarget))}}><label>Changes requested<input required name="note" maxLength="500"/></label><button disabled={saving}>Return to manager</button></form></>}
 {!admin&&c.status==='returned'&&c.mine&&<><p>{c.history.at(-1).note}</p><Proposal {...{c,businesses,change,busy:saving}}/></>}
 {!admin&&['approved','paused'].includes(c.status)&&<><p>{c.spec.automatic==='yes'?'Currently enabled territory searches may run within this budget.':'Automatic discovery stays off.'}</p><button disabled={saving} onClick={()=>change('launch',c)}>Launch campaign</button></>}
 {c.status==='live'&&<button disabled={saving} onClick={()=>change('pause',c)}>Pause campaign</button>}
 </article>)}</>}
 {tab==='Daily review'&&<>
 <p>Check newer activity before escalating promises. Open the record to verify the outcome or schedule the next step.</p>
 {work.slice(0,limit).map(r=><button className="ss-row" key={r.id} onClick={()=>open?.(board.rows.find(x=>x.id===r.id)||r)}>{r.reason} · {r.name}</button>)}
 {!work.length&&<p>No open contact exceptions.</p>}
 {work.length>limit&&<button onClick={()=>more(limit+12)}>Show more</button>}
 {navigate&&<div className="ss-tabs"><button onClick={()=>navigate('activity')}>All callbacks</button><button onClick={()=>navigate('communications')}>Inbound inbox</button><button onClick={()=>navigate('pipeline')}>Team pipeline</button></div>}
 {stock.filter(r=>r.state==='hold').length>0&&<button onClick={()=>selectBatch(stock.find(r=>r.state==='hold').batch,'hold')}>Review holds</button>}
 <p>Review inactive contacts under Manage active and inactive contacts before restoring.</p></>}
 {['Supply','Results'].includes(tab)&&<>
 {tab==='Supply'&&live.length>1&&<p>Agents working across campaigns share their available slots equally. Adjust counts in the private pool.</p>}
 {!live.length&&tab==='Supply'&&<p>No live campaign. Review the private pool below while waiting for approval.</p>}
 {(tab==='Supply'?live:campaigns).map(c=>{
  const {team,short,ready,need,picks}=distribution(c,sharedCapacity(c,live,agents),stock)
  const linked=stock.concat(data.existing||[]).filter(p=>p.campaign===c.id)
  const results=campaignResults(c,linked,board.rows,board.deals||[])
  return <article key={c.id}><h3>{c.spec.title} · {c.spec.city}</h3>
  {tab==='Supply'?<>
   <LinkContact c={c} rows={board.rows} busy={saving} change={change}/>
   <p>Next five working days · {need} needed · {ready} ready · <strong>{short} short</strong></p>
   <p>{need?Math.min(5,5*ready/need).toFixed(1)+' of 5 days covered at forecast demand':'No uncovered slots in forecast'}</p>
   {team.map(a=><p key={a.id}><b>{a.label}</b> · {a.held} commitments · {a.fresh} first contacts · {a.today} new slots today</p>)}
   {!team.length&&<p>Set a matching territory and daily allowance in Team &amp; settings.</p>}
   <button disabled={!picks.length||busy} onClick={()=>show({org,action:'assign',request_id:crypto.randomUUID(),items:picks,campaign:c.id})}>Preview today’s split ({picks.length})</button>
   {preview?.campaign===c.id&&<section><p>Based on territory and remaining capacity. Use the pool below for manual counts.</p>
    {preview.items.map(p=><p key={p.id}>{stock.find(x=>x.id===p.id)?.name} → {byId(p.agent)}</p>)}
    <button disabled={busy} onClick={async()=>{if(await submit(preview))show(null);else warn('Assignment not confirmed. Check the message in the pool and refresh before retrying.')}}>Confirm allocation</button>
    <button disabled={busy} onClick={()=>show(null)}>Cancel</button></section>}
   </>:<>
   <p>Logged spend {dollars(c.logged)} · Committed {dollars(c.committed)} of {dollars(c.budget)} · {c.pendingCosts} pending costs</p>
   <p>{linked.length} linked · {results.held} held meetings · {results.qualified} qualified · {results.won} won</p>
   <p>Logged cost per qualified opportunity · {results.qualified&&!c.pendingCosts?dollars(c.logged/results.qualified):'Unavailable'}</p>
   {[...new Set(linked.map(p=>p.source))].map(source=>{
    const group=linked.filter(p=>p.source===source),f=campaignResults(c,group,board.rows,board.deals||[])
    return <p key={source}>{source} · {group.length} linked · {f.qualified} qualified · {f.won} won</p>
   })}
   {!admin&&c.status==='live'&&<details><summary>Record external expense</summary>
    <form onSubmit={e=>{e.preventDefault();change('cost',c,{...values(e.currentTarget),request:crypto.randomUUID()})}}>
    <label>Amount in USD<input required name="amount" type="number" min="0.01" step="0.01"/></label>
    <label>Source and expense reference<input required name="note" maxLength="500"/></label>
    <button disabled={saving}>Record expense</button></form></details>}</>}
  </article>
 })}
 {tab==='Results'&&<p>Only linked meetings and deals count. External costs rely on manager entries.</p>}
 </>}
 </section>
}

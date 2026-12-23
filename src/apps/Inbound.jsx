import {useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase'
import {summary,groups,open,sources,stages} from '../data/inbound.mjs'
import './inbound.css'

const when=v=>v?new Date(v).toLocaleString():'—'
const money=v=>Number(v||0).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2})
const values=e=>{e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget))}
const pct=(n,d)=>d?Math.round(n*100/d)+'%':'—'
const str=v=>typeof v==='string'?v:''
function Metrics({rows,costs,label}){
 const [key,group]=useState('Channel')
 const a=summary(rows)
 return <details><summary>Performance · All time</summary>
 <p>{a.total} valid · {a.waiting} unanswered · {a.qualified} qualified · {a.won} won · {pct(a.won,a.total)} conversion</p>
 <p>Average time to logged response {a.response==null?'—':a.response+' min'} · Open {money(a.pipeline)} · Won {money(a.revenue)}</p>
 <select value={key} aria-label="Report by" onChange={e=>group(e.target.value)}>{['Channel','Campaign','Agent','First source','Latest source','Landing page'].map(x=><option key={x}>{x}</option>)}</select>
 {groups(rows,x=>({'Channel':x.source,Campaign:str(x.payload.campaign),Agent:label(x.agent),'First source':str(x.payload.first),'Latest source':str(x.payload.referral),'Landing page':str(x.payload.landing)})[key]).map(([name,t])=>{
 const cost=key==='Campaign'&&Object.hasOwn(costs,name)?Number(costs[name]):null
 return <article key={name}><b>{name}</b> · {t.total} inquiries · {t.qualified} qualified · {t.waiting} waiting · {t.won} won ({pct(t.won,t.total)}) · {money(t.revenue)} revenue · {money(t.pipeline)} open · {t.response==null?'—':t.response+' min'} avg.
 {cost!=null&&<p>Spend {money(cost)} · CAC {t.won?money(cost/t.won):'—'} · ROAS {cost?(t.revenue/cost).toFixed(2)+'×':'—'}</p>}</article>})}
 </details>
}
export function Case({row:r,label,manager,team,send,onOpen,expanded}){
 const d=r.payload,base={id:r.request,version:r.version}
 return <details open={expanded} className="ib-case"><summary><strong>{str(d.name)}</strong> · {r.source} · {r.stage} · {label(r.agent)} {open(r.stage)&&((r.follow&&Date.parse(r.follow)<Date.now())||(!r.responded&&Date.parse(r.deadlines[0])<Date.now()))&&<mark>Overdue</mark>}</summary>
 <small>{when(r.created_at)} · Next action {when(r.follow||(!r.responded&&open(r.stage)?r.deadlines[0]:null))}</small>
 <p>{[d.company_name,d.email,d.phone,d.website].map(str).filter(Boolean).join(' · ')}</p>
 <p>{[d.service,d.timeline,d.notes].map(str).filter(Boolean).join(' · ')}</p>
 <small>{[d.first,d.referral,d.medium,d.campaign,d.landing,d.page,d.referrer].map(str).filter(Boolean).join(' · ')}</small>
 <p>{r.contact&&expanded===undefined&&<button type="button" onClick={()=>onOpen(r.contact)}>Open contact</button>} {r.deal&&'Linked to sales pipeline'} · {money(r.amount)}</p>
 {open(r.stage)&&manager&&<form key={'a'+r.version} onSubmit={e=>send({...base,op:'assign',...values(e)})}><select name="agent" aria-label="Assignee" required defaultValue={r.agent||''}><option value="">Choose owner</option>{team.map(m=><option value={m.uid} key={m.uid}>{m.label}</option>)}</select><button>{r.agent?'Reassign':'Assign'}</button></form>}
 {open(r.stage)&&<form key={r.version} onSubmit={e=>{const v=values(e);send({...v,...base,op:'update',due:v.due?new Date(v.due).toISOString():''})}}>
 <label>Stage<select name="stage" defaultValue={r.stage}>{stages.filter(s=>!r.agent?['New','Lost','Spam'].includes(s):s!=='New'&&(manager||open(s))&&(!['Proposal','Negotiation','Won'].includes(s)||manager&&r.qualified_at)).map(s=><option key={s}>{s}</option>)}</select></label>
 {manager&&<label>Value in USD<input type="number" min="0" step="0.01" name="amount" defaultValue={r.amount}/></label>}
 <label>Next follow-up<input name="due" type="datetime-local" /></label>
 <label>Response, note or loss reason<input name="note" maxLength="1500" placeholder="Log the actual response before advancing"/></label>
 <button>Save update</button></form>}
 <details><summary>History</summary>{[...r.history].reverse().map((h,i)=><p key={i}>{when(h.at)} · {h.event} {h.actor&&label(h.actor)} {h.agent&&'→ '+label(h.agent)} {h.note}</p>)}</details>
 </details>
}
export default function Inbound(props){return <Desk key={props.org} {...props}/>}
function Desk({org,revision,onOpen,mode,onSaved}){
 const [data,set]=useState(null),[error,fail]=useState(''),[busy,wait]=useState(false),[q,find]=useState(''),[source,choose]=useState('All'),[filter,show]=useState('Active'),[limit,more]=useState(25),[notice,say]=useState('')
 const seq=useRef(0),pending=useRef(false),retry=useRef(null)
 async function send(cmd={},done){
 if(!org||pending.current)return
 const ticket=++seq.current
 if(cmd.op){pending.current=true;wait(true);say('')}
 try{
 const result=await supabase.rpc('sales_inbound',{org_id:org,cmd})
 if(ticket!==seq.current)return
 if(result.error)throw result.error
 set(result.data);fail('');if(cmd.op){say('Saved');done?.();onSaved?.()}
 }catch(e){if(ticket===seq.current){set(null);say('');fail(e.message||'Could not load inbound. Try again.')}}
 finally{if(cmd.op){pending.current=false;wait(false)}}
 }
 useEffect(()=>{send();const id=setInterval(()=>{if(!document.hidden)send()},60000);return()=>clearInterval(id)},[org,revision])
 const {rows:raw,team:users,manager,hours,costs,imports}=data||{},rows=raw||[],team=users||[],label=id=>id?team.find(t=>t.uid===id)?.label||'Team member':'Unassigned'
 const filtered=rows.filter(r=>(source==='All'||r.source===source)&&(filter==='All stages'||(filter==='Active'?open(r.stage):filter==='Unassigned'?!r.agent&&open(r.stage):filter===r.stage))&&JSON.stringify(r.payload).toLowerCase().includes(q.toLowerCase()))
 return <section className="ib26" aria-label="Inbound inquiries">
 {!mode&&<div className="ib-head"><b>Inbound · {error?'Unavailable':data?rows.filter(r=>open(r.stage)).length+' active':'Loading…'}</b><button type="button" disabled={busy} onClick={()=>send()}>Refresh</button><small role="status">{busy?'Saving…':notice}</small></div>}
 {mode&&<div role="status">{busy?'Saving…':notice||(!data&&!error?'Loading…':'')}</div>}
 {error&&<p role="alert">{error} <button onClick={()=>send()}>Retry</button></p>}
 {data&&<fieldset disabled={busy}>
 {manager&&<>{(!mode||mode==='reports')&&<Metrics rows={rows} costs={costs||{}} label={label}/>}
 {(!mode||mode==='create')&&<details open={mode==='create'}><summary>Add inquiry or import a conversation</summary>
 <form onSubmit={e=>{const form=e.currentTarget,{source,...payload}=values(e),fingerprint=JSON.stringify([source,payload]);if(retry.current?.fingerprint!==fingerprint)retry.current={fingerprint,id:crypto.randomUUID()};send({op:'create',source,payload,id:retry.current.id},()=>{retry.current=null;form.reset();show('Active');choose('All');find('')})}}>
 <select name="source" aria-label="Channel">{sources.map(s=><option key={s}>{s}</option>)}</select>
 {['name','company_name','phone','email','service','campaign','referral','notes'].map(k=><label key={k}>{k.replace('_',' ')}<input name={k} type={k==='email'?'email':'text'} maxLength={k==='notes'?1500:120} required={['name','notes'].includes(k)}/></label>)}<button>Add inquiry</button></form>
 <small>Recent incoming calls and your received email. Social and referral entries can be recorded manually.</small>
 {(imports||[]).map(m=><p key={m.id}>{m.source} · {m.label} · {when(m.stamp)} <button onClick={()=>send({op:'import',source:m.source,id:m.id})}>Import</button></p>)}
 </details>}
 {(!mode||mode==='settings')&&<details><summary>Business hours &amp; campaign spend</summary>
 <p>New inquiries only · 15, 30 and 60 working minutes · Defaults to 24/7</p>
 <form onSubmit={e=>{const v=values(e);send({...v,op:'hours',weekdays:!!v.weekdays})}}>
 <label>Time zone<input name="zone" required defaultValue={hours?.zone||'UTC'}/></label><label>Start hour<input type="number" min="0" max="23" name="start" required defaultValue={hours?.start_hour??0}/></label><label>End hour<input type="number" min="1" max="24" name="end" required defaultValue={hours?.end_hour??24}/></label><label>Weekdays only<input type="checkbox" name="weekdays" defaultChecked={hours?.weekdays}/></label><button>Save hours</button></form>
 <form onSubmit={e=>send({op:'cost',...values(e)})}><label>Campaign<input required name="campaign" maxLength="120"/></label><label>Total spend USD<input required name="spend" type="number" min="0" step="0.01"/></label><button>Set spend</button></form>
 </details>}</>}
 {!mode&&<><div className="ib-head"><select aria-label="Filter channel" value={source} onChange={e=>choose(e.target.value)}>{['All',...sources].map(s=><option key={s} value={s}>{s==='All'?'All channels':s==='Website'?'Website inquiries':s}</option>)}</select>
 <select aria-label="Filter stage" value={filter} onChange={e=>show(e.target.value)}>{['Active','Unassigned','All stages',...stages].map(s=><option key={s}>{s}</option>)}</select>
 <input type="search" aria-label="Search inquiries" value={q} placeholder="Search inquiries" onChange={e=>find(e.target.value)}/></div>
 {!filtered.length&&<p>No matching inquiries</p>}
 {filtered.slice(0,limit).map(r=><Case key={r.request} row={r} {...{label,manager,team,send,onOpen}}/>)}
 {filtered.length>limit&&<button onClick={()=>more(limit+25)}>Show more</button>}</>}</fieldset>}</section>
}

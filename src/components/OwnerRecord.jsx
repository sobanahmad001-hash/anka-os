import {useState,useEffect,useRef} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {prepareActivity} from '../data/salesActivitySave.js'
import {showTime} from '../data/ownerWorkshop.js'
import {meetingLabel} from '../data/salesWork.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {discoveryGaps,proposedPlan} from '../data/sphereProduction.js'
import {Brief} from './ProjectRoleWork.jsx'
import {WorkTools} from '../hooks/workTools.js'
import SphereDeliveryEvidence from './SphereDeliveryEvidence.jsx'
import SphereProduction from './SphereProduction.jsx'
import Deal from '../apps/SalesDelivery.jsx'
import SalesHandoff from '../apps/SalesHandoff.jsx'

const projectPath=id=>'/sphere/workspace/projects/'+id+'?tab=work&workView=pipeline'
const read=async request=>{
 const {data,error}=await request
 if(error)throw Error(error.message)
 return data
}
export function workRead(t){
 return read(supabase.rpc('project_role_work',{p_project:t.id,p_action:'read',p_kind:t.kind,p_source:t.card}))
}
function talk(t,p_action,p_input={}){
 return read(supabase.rpc('team_work_collaboration',{p_project:t.id,p_kind:t.kind,p_source:t.card,p_action,p_input}))
}
function Draft({t,draft,detail,title,refresh,sent}){
 const [busy,spin]=useState(false),[notice,say]=useState(''),[step,check]=useState(false)
 const attempt=useRef(null),lock=useRef(false)
 const sales=t.type!=='work'
 const body=draft.value.trim()
 const destination=sales?'Sales activity note':'shared task discussion'
 async function save(){
  if(lock.current||!body||draft.conflict)return
  lock.current=true;spin(true);say('')
  try{
   if(sales){
    const req=prepareActivity(attempt.current,{target:t.id,entry_kind:'Note',body,metadata:{},next_title:null,next_due:null})
    attempt.current=req
    await read(supabase.rpc('sales_log_entry',req.args))
   }else{
    const latest=await workRead(t)
    if(!detail||latest.version!==detail.version||latest.design?.id!==detail.design?.id)throw Error('Work changed. Refresh and review the current version first.')
    if(attempt.current?.body!==body)attempt.current={id:crypto.randomUUID(),body,reply_to:null,mention:null}
    await talk(t,'post',attempt.current)
   }
   attempt.current=null;draft.clear();check(false);say(sales?'Note saved in Sales.':'Feedback shared on the task. Approval is unchanged.')
   sent?.();refresh()
  }catch(e){say(e.message)}
  finally{spin(false);lock.current=false}
 }
 return <div className="ow-draft">
 <strong>Private draft</strong><p>Kept in this tab. Only the text you confirm below is shared.</p>
 <textarea value={draft.value} rows={5} disabled={busy||draft.locked} onChange={e=>{draft.setValue(e.target.value);check(false);say('')}} placeholder={sales?'Call notes, proposal or follow-up…':'Feedback for the designer or writer…'}/>
 {draft.conflict&&<button className="ow-link" onClick={draft.keep}>Record changed · keep draft after checking the latest work</button>}
 <div className="ow-pills">
 {body&&<button onClick={async()=>{try{await navigator.clipboard.writeText(draft.value);say('Copied.')}catch{say('Select the text to copy it manually.')}}}>Copy text</button>}
 <button disabled={!body||busy||draft.conflict||(!sales&&!detail)||body.length>4000} onClick={()=>check(!step)}>{step?'Cancel':sales?'Review Sales note':'Review team feedback'}</button>
 </div>
 {body.length>4000&&<small>Shorten to 4,000 characters to share.</small>}
 {step&&<div className="ow-note"><b>{title} · {destination}</b><p>{body}</p>
 <button className="ow-action" onClick={save} disabled={busy}>{sales?'Save internal note':'Share on this task'}</button></div>}
 {notice&&<p role="status">{notice}</p>}
 </div>
}

function Work({t,s,refresh,detail,draft}){
 const {r,p,note}=s.work.find(x=>x.target.id===t.id&&x.target.kind===t.kind&&x.target.card===t.card)
 const [thread,setThread]=useState(null),[rev,tick]=useState(0)
 useEffect(()=>{let ok=true;talk(t,'read').then(data=>{if(ok)setThread(data.thread||[])}).catch(()=>{if(ok)setThread(false)});return()=>{ok=false}},[t,rev])
 return <>
 <div className="ow-note"><b>{p.name} · {note}</b>
 <p>{r.writer?p.writers.find(w=>w.id===r.writer)?.name||'Assigned':'No writer assigned'} · {r.due||'No due date'}</p></div>
 <div className="ow-pills"><Link to={projectPath(p.project)}>Project Work ↗︎</Link>
 {r.kind==='page'&&<><Link to={pageWorkspacePath(p.project,r.id,'design')}>Page design ↗︎</Link>
 <Link to={pageWorkspacePath(p.project,r.id,'wordpress')}>WordPress ↗︎</Link></>}</div>
 {r.delivery&&<div className="ow-note"><b>Release evidence · {r.stage}</b><p>{r.delivery.accepted?'Draft accepted':'Draft acceptance pending'} · {r.delivery.seoMatches?'SEO matches':'Check SEO'}</p>
 {r.delivery.check?.widths&&<p>{r.delivery.check.widths.length} widths checked · {r.delivery.check.widths.filter(w=>w.issues>0).length} with issues</p>}</div>}
 <Draft {...{t,draft,detail,refresh}} title={p.name+' / '+r.title} sent={()=>tick(n=>n+1)}/>
 <details><summary>Team discussion {thread?'· '+thread.length:''}</summary>
 {thread===false?'Discussion unavailable':thread?.length?thread.map(m=><p key={m.id}><b>{m.name} · </b>{m.body}</p>):'No messages loaded.'}</details>
 <details open><summary>Copy, design and approval</summary>
 <WorkTools.Provider value={{mode:'manager'}}><Brief project={t.id} kind={r.kind} id={r.id} onSaved={refresh}/></WorkTools.Provider></details>
 {r.delivery&&<details><summary>Release checks and verification</summary>
 <SphereDeliveryEvidence projectId={p.project} kind={r.kind} sourceId={r.id} onChanged={refresh}/></details>}
 </>
}

function Opportunity({t,s,actor,org,refresh,draft,go}){
 const d=s.deals.find(a=>a.id===t.id)
 const [record,set]=useState(null),[receipt,save]=useState(null),[error,fail]=useState('')
 const [revision,tick]=useState(0)
 useEffect(()=>{
  let live=true
  async function fetchDeal(){
   const row=await read(supabase.from('sales_records').select('*').eq('organization_id',org).eq('kind','deal').eq('id',t.id).eq('archived',false).single())
   if(!row||row.organization_id!==org||row.id!==t.id)throw Error('Reopen the current deal.')
   const handoff=await read(supabase.from('sales_handoffs').select('project_id,brief').eq('deal_id',t.id).maybeSingle())
   if(live){set(row);save(handoff);fail('')}
  }
  fetchDeal().catch(e=>{if(live){set(null);fail(e.message)}})
  return()=>{live=false}
 },[org,t.id,revision])
 function update(){tick(v=>v+1);refresh()}
 const project=receipt&&s.plans.find(p=>p.project===receipt.project_id)
 return <>
 <p>{d.state} · {d.milestone||d.stage} · {d.amount??'Value not recorded'} {d.currency}</p>
 {error&&<p role="alert">{error}</p>}
 {receipt?<div className="ow-note"><b>Linked to Sphere</b><p>{receipt.brief}</p>
 {project?<button className="ow-action" onClick={()=>go({type:'project',id:project.project})}>Continue in {project.name} →</button>:<Link to={projectPath(receipt.project_id)}>Open project ↗︎</Link>}</div>
 :d.state==='won'&&record?<div className="ow-native">
 <p>Review the client, destination and selected material. Confirming creates or links the Sphere project.</p>
 <SalesHandoff record={record} isAdmin won onReceipt={update}/></div>:<p>Project handoff opens for a won deal.</p>}
 <Draft t={t} draft={draft} title={d.name} refresh={update}/>
 <details><summary>Deal decisions and delivery</summary><Deal id={d.id} admin actor={actor} revision={revision} onChange={update}/></details>
 <Link to={'/sphere/sales?record='+d.id}>Full deal in Sales ↗︎</Link></>
}
export default function OwnerRecord(props){
 const {t,s,go,refresh,draft}=props
 if(t.type==='deal')return <Opportunity {...props}/>
 if(t.type==='work')return <Work {...props}/>
 if(t.type==='project'){
  const p=s.plans.find(p=>p.project===t.id)
  const gaps=discoveryGaps(proposedPlan(p))
  return <>
  <p>{p.services.map(x=>x.name).join(' · ')||'No active services'} · {p.decisions?.[1]?'Plan activated':'Discovery and planning'}</p>
  <Link to={projectPath(p.project)}>Full Project Work ↗︎</Link>
  {p.brief&&<details><summary>Project brief</summary><p>{p.brief}</p></details>}
  {!p.decisions?.[1]&&<div className="ow-note">Discovery · {gaps.join(' · ')||'Core answers recorded'}</div>}
  <SphereProduction key={t.id} id={t.id} expanded={!p.decisions?.[1]} refresh={refresh}/>
  <h3>Assignments · {p.cards.length}</h3>
  {s.work.filter(w=>w.p===p).map(({r,target,note})=><button key={r.kind+r.id} className="ow-row" onClick={()=>go(target)}>
   <span><small>{r.kind==='page'?'Website':r.kind==='guideline_general'?'Brand':'Work'} · {r.due||'No date'}</small>
   <b>{r.title}</b><small>{note}</small></span><span>→</span></button>)}
  </>
 }
 const r=s.contacts.find(c=>c.id===t.id)
 return <>
 <p>{[r.details.company_name,r.details.industry,r.label].filter(Boolean).join(' · ')}</p>
 <div className="ow-pills"><Link to={'/sphere/sales?record='+r.id}>Open contact and calling tools ↗︎</Link></div>
 {r.meetings?.map(m=><div className="ow-note" key={m.id}><b>{meetingLabel(m)}</b>
 <p>{showTime(m.starts)} local · {m.zone&&showTime(m.starts,m.zone)+' '+m.zone}</p>
 <p>{[m.problem,m.answer,m.next_step,m.result].filter(Boolean).join('\n')}</p>
 {/^https:\/\/[^\s]+$/i.test(m.link)&&<a href={m.link} target="_blank" rel="noreferrer">Open meeting ↗︎</a>}
 {s.deals.some(d=>d.id===m.deal)&&<button className="ow-link" onClick={()=>go({type:'deal',id:m.deal})}>Open linked deal →</button>}</div>)}
 <Draft t={t} title={r.name} draft={draft} refresh={refresh}/>
 <h3>Recent activity</h3>{r.history?.length?r.history.slice(0,6).map((e,i)=><p key={i}><b>{showTime(e.occurred_at)}</b> · {e.summary}</p>):<p>No activity in this snapshot.</p>}
 <h3>Open tasks</h3>{r.tasks.length?r.tasks.map(task=><p key={task.id}>{task.title} · {showTime(task.due_at)}</p>):<p>No open tasks recorded.</p>}
 </>
}

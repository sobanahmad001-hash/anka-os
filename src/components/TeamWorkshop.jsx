import {groupHolds,workshopCommand} from '../data/sharedWorkshop.js'
import DesignerWorkspace from './DesignerWorkspace.jsx'
import GuidedWorkspace from './GuidedWorkspace.jsx'
const PlainChat=({children})=>children
import {useEffect,useRef,useState} from 'react'
import {queueState} from '../data/teamNavigation.js'
import {useWorkingDraft} from '../hooks/useWorkingDraft.js'
import {attention,managerWork,batchRows,batchStamp,queueSummary,runBatch,welcome} from '../data/teamWorkshop.js'
import {draftPackage} from '../data/teamAssistant.js'
import {createContextChatRunnerRepository} from '../data/contextChatRunnerTransport.js'
import {supabase} from '../lib/supabase'
import {WorkTools} from '../hooks/workTools.js'
import TeamCollaboration from './TeamCollaboration.jsx'
import TeamHandoffs from './TeamHandoffs.jsx'
import ManagerFlow from './ManagerFlow.jsx'
import './teamWorkshop.css'

async function call(name,args){
 const {data,error}=await supabase.rpc(name,args)
 if(error)throw Error(error.message)
 return data
}
const button='workspace-button'
function Tasks({items,open,mode}){
 return items.map((r,i)=><button type="button" className={'ws-task'+(!i?' ws-first':'')} key={r.key} onClick={()=>open(r.key)}>
  <span><small>{r.project.project_name} · {r.status}</small>
  <strong>{r.card.title}</strong>
  <small>{r.owner||'Owner pending'} · <span className={r.late?'tw-late':''}>{r.target?(r.late?'Overdue · ':'Due ')+r.target:'No deadline'}</span>
   {r.unread>0?' · '+r.unread+' unread':''}</small></span>
  <span>{r.nextAction||welcome[mode][2]}　→</span>
 </button>)
}

function PageGroup({mode,rows,id,open}){
 const [chosen,select]=useState([]),[results,record]=useState({}),[busy,spin]=useState(false),[error,fail]=useState('')
 const eligible=batchRows(rows,mode,id)
 const selected=eligible.filter(r=>chosen.includes(batchStamp(r))&&!results[batchStamp(r)])
 const current=useRef(rows),running=useRef(false)
 useEffect(()=>{current.current=rows},[rows])
 useEffect(()=>()=>{running.current=false},[])
 const action={studio:'Draft page packages',design:'Plan visual assets',manager:'Check for exceptions'}[mode]
 async function start(){
  if(running.current||!selected.length||!window.confirm(action+' for '+selected.length+' pages? Each uses one private AI request with project charges. Nothing is submitted.'))return
  running.current=true
  spin(true);fail('')
  let last
  try{
   await runBatch({rows:selected,mode,projectId:id,readRows:()=>current.current,active:()=>running.current,
    call,run:createContextChatRunnerRepository(supabase).run,
    progress:(item,status,text)=>{const key=batchStamp(item);last=key;record(old=>({...old,[key]:{status,text}}))}})
  }catch(e){
   if(last)record(old=>old[last]?.text?old:{...old,[last]:{status:'Check this assignment'}})
   fail(e.message+' Open the affected page to check its private chat. Completed replies are kept.')
  }
  finally{spin(false);running.current=false}
 }
 const text=eligible.map(r=>[r,results[batchStamp(r)]?.text]).filter(([,t])=>t)
 const overlap=new Map()
 for(const [r,t] of text){
  const copy=draftPackage(t,'page')?.copy||t
  for(const part of new Set(copy.toLowerCase().split(/[.!?\n]/).map(v=>v.trim()).filter(v=>v.length>50))){
   if(!overlap.has(part))overlap.set(part,[])
   overlap.get(part).push(r.card.title)
  }
 }
 const duplicates=[...overlap].filter(([,names])=>names.length>1)
 return <section className="ws-panel">
  <h2>{action}</h2>
  <p>Choose current pages in this project. Each reply stays in the original assignment chat for review. Leaving this screen stops further requests.</p>
  {!eligible.length?<p role="status">No eligible pages. Check assignments and dependencies in Project Work.</p>:<>
   <div className="tw-line"><button disabled={busy} className={button} onClick={()=>select(eligible.map(batchStamp))}>Select all</button>
    <button disabled={busy} onClick={()=>select([])}>Clear</button>
    {busy?<button className={button} onClick={()=>{running.current=false}}>Stop after current request</button>
    :<button className="ws-cta" disabled={!selected.length} onClick={start}>{action} · {selected.length}</button>}</div>
   {error&&<p role="alert">{error}</p>}
   {eligible.map(r=>{
    const k=batchStamp(r),result=results[k]
    return <div className="ws-item" key={k}><div className="tw-line"><label><input type="checkbox" disabled={busy||!!result} checked={chosen.includes(k)}
      onChange={e=>select(e.target.checked?[...chosen,k]:chosen.filter(x=>x!==k))}/> {r.card.title}</label>
     <small role="status">{result?.status||r.status}</small>
     <button disabled={busy} onClick={()=>open(r.key)}>Open assignment ↗</button></div>
     {result?.text&&<details><summary>Preview private reply</summary><p className="whitespace-pre-wrap">{draftPackage(result.text,'page')?.copy||result.text}</p></details>}
    </div>
   })}
   {!!duplicates.length&&<details open><summary>Repeated wording · {duplicates.length}</summary>
    {duplicates.map(([part,names])=><p key={part}>{names.join(' / ')} — {part}</p>)}</details>}
  </>}
 </section>
}

function Conversations({id,mode,open,revision}){
 const [list,set]=useState([]),[filter,find]=useState(''),[error,fail]=useState(false)
 useEffect(()=>{
  let live=true
  const kinds=['workshop_'+mode,...mode==='design'?[]:['research_'+mode]]
  Promise.all(kinds.map(async kind=>{
   const data=await call('team_work_collaboration',{p_project:id,p_kind:kind,p_source:id,p_action:'topics'})
   return data.map(t=>({...t,kind}))
  })).then(all=>{if(live){set(all.flat().sort((a,b)=>b.updated.localeCompare(a.updated)));fail(false)}})
  .catch(()=>{if(live){set([]);fail(true)}})
  return()=>{live=false}
 },[id,mode,revision])
 if(error)return <small>Chat history unavailable. Reopen the project to retry.</small>
 if(!list.length)return null
 return <details className="ws-recents"><summary>Private conversations · {list.length}</summary>
  <input type="search" aria-label="Search private conversations" placeholder="Find a conversation" value={filter} onChange={e=>find(e.target.value)}/>
  {list.filter(t=>t.title.toLowerCase().includes(filter.toLowerCase())).map(t=><button key={t.kind+t.id} onClick={()=>open(t)}>
    {t.title}<small>{t.kind.startsWith('research')?'Research · ':''}{new Date(t.updated).toLocaleDateString()}</small>
  </button>)}
 </details>
}

export default function TeamWorkshop({actor,mode,rows,project,assigned,choose,open,navigate,refresh,media,initial,route,inspectPage,openDesign}){
 const [panel,set]=useState(initial==='pick'?'':initial||''),[topic,chat]=useState(()=>['workshop','research'].includes(initial)?{kind:initial+'_'+mode,id:crypto.randomUUID()}:null),[revision,update]=useState(0)
 const id=project?.project_id
 const [personal,changeView]=useState(()=>initial==='draft'||(mode==='manager'&&queueState(actor,mode,'managerView').personal===true))
 function switchView(personal){
  changeView(personal)
  queueState(actor,mode,'managerView',{personal})
 }
 const mine=mode==='manager'&&personal
 const [title]=welcome[mine?'studio':mode]
 const role=welcome[mode][1]
 const grouped=mode==='manager'&&!mine?groupHolds(rows).filter(g=>g.rows.length>1):[]
 const waiting=new Set(grouped.flatMap(g=>g.rows))
 const items=(mine?managerWork(rows):attention(rows,mode)).filter(r=>!waiting.has(r))
 const blockers=items.filter(r=>r.blocked).length+grouped.length
 const [more,expand]=useState(false)
 const manager=mode==='manager'
 const finished=manager?rows.filter(r=>!r.legacy&&!r.inventory&&(r.done||r.card.copy_approved||r.card.approved)):[]
 const [intent,request]=useState(initial==='pick'?'workshop':'')
 const scratch=useWorkingDraft(['ideas',id,mode].join('/'),'','local',Boolean(id))
 const inProgress=useWorkingDraft(['last-topic',id,mode].join('/'),null,'local',Boolean(id))
 function begin(e){
  e.preventDefault()
  const cmd=workshopCommand(scratch.value)
  if(cmd&&route){scratch.clear();route(cmd,id);return}
  const next={kind:'workshop_'+mode,id:crypto.randomUUID(),seed:scratch.value.trim()}
  chat(next);set('workshop');inProgress.setValue({...next,seed:undefined});scratch.clear()
 }
 function go(action){
  if(!id){request(action);return}
  request('')
  const next=['workshop','research'].includes(action)?{kind:action+'_'+mode,id:crypto.randomUUID()}:null
  set(action)
  if(next)inProgress.setValue(next)
  chat(next)
 }
 const intake=manager&&['discovery','plan'].includes(project?.intake)
 const planLabel=project?.intake==='plan'?'Review discovery & approve M1':project?.intake==='active'?'Milestones & batches':'Project discovery'
 const options=[...(manager?[['plan',planLabel]]:[]),['workshop','＋ New project chat'],...(mode!=='design'?[['research','Web research']]:[['media','Project media']]),
  ...manager?[
    ...(!intake&&(!project||project.lanes.includes('content')))?[['draft','Draft page packages']]:[],
    ...mine||intake?[]:[['group','Review pages']]
   ]:[['group','Work on pages']]]
 function resume(t){
  if(!['workshop_'+mode,...mode==='design'?[]:['research_'+mode]].includes(t.kind))return
  set(t.kind.split('_')[0]);chat(t)}
 const Desk=manager&&id&&panel!=='research'?GuidedWorkspace:mode==='design'&&id?DesignerWorkspace:PlainChat
 const overview=id?queueSummary(rows,id):null
 return <div className={'ws-home'+(panel?' ws-working':'')}>
  <div className="ws-bar"><span>{role} Workshop</span>
   <select className={button} aria-label="Workshop project" value={id||''} onChange={e=>choose(e.target.value,'')}>
    <option value="">All my projects</option>{assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
   </select></div>
  {panel?<div className="ws-body">
   <button className="ws-back" onClick={()=>go('')}>← Today</button>
   {topic&&<><div className="tw-line"><h1>{panel==='research'?'Website research':'Private project chat'}</h1>
    <button className={button} onClick={()=>go(panel)}>＋ New</button></div>
    <Desk key={id} id={id} designProject={project} designRows={rows} openDesign={openDesign} refresh={refresh} openWork={(c,area)=>['brand','keywords','wordpress'].includes(area)?inspectPage(id,c?.id):open([mode,id,c.kind,c.id].join('/'))} release={()=>navigate('Operations')}>
    <WorkTools.Provider value={{mode,topic:true,action:cmd=>route(cmd,id),refresh,openWork:c=>open([mode,id,c.kind,c.id].join('/')),release:()=>navigate('Operations'),research:panel==='research',overview,seed:topic.seed,remember:()=>inProgress.setValue({kind:topic.kind,id:topic.id}),updated:()=>update(x=>x+1)}}>
     <TeamCollaboration key={topic.kind+topic.id} projectId={id} sourceId={topic.id} kind={topic.kind}/>
    </WorkTools.Provider></Desk></>}
   {panel==='media'&&media}
   {panel==='draft'&&manager&&(project?.lanes.includes('content')?
     <PageGroup key={'draft/'+id} mode="studio" {...{rows,id,open}}/>:<p role="status">Content access is required on this project.</p>)}
   {panel==='group'&&<PageGroup {...{mode,rows,id,open}}/>}
   {panel==='plan'&&manager&&<ManagerFlow id={id} expanded refresh={refresh} release={()=>navigate('Operations')} openWork={c=>open([mode,id,c.kind,c.id].join('/'))}/>}
  </div>:<div className="ws-start">
   <svg width="38" height="38" viewBox="0 0 40 40" className="ws-spark" aria-hidden="true">{Array.from({length:12},(_,i)=><path key={i} d="M20 3V14" transform={'rotate('+i*30+' 20 20)'} stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"/>)}</svg>
   {manager&&<div className="ws-tabs" role="group" aria-label="Manager view">
    <button type="button" aria-pressed={!mine} onClick={()=>switchView(false)}>Manage Team</button>
    <button type="button" aria-pressed={mine} onClick={()=>switchView(true)}>My Work</button>
   </div>}
   <h1>{intake?(project.intake==='discovery'?'Start with project discovery':'Review the execution plan'):title}</h1>
   <p>{items.filter(r=>r.actionable).length} ready for you · {blockers} {blockers===1?'blocker':'blockers'} · {items.filter(r=>r.late).length} overdue</p>
   {id&&<form className="ws-idea" onSubmit={begin}>
     <textarea placeholder="Ask Anka, find assets or open a tool…" aria-label="Private project idea" rows={2} maxLength={4000} value={scratch.value} onChange={e=>scratch.setValue(e.target.value)}/>
     <div className="tw-line"><small>Private · {project.project_name}</small>
     <button disabled={!scratch.value.trim()} className="ws-cta">{workshopCommand(scratch.value)?'Open '+workshopCommand(scratch.value).action+' →':'Review in chat →'}</button></div>
   </form>}
   {id&&inProgress.value&&<button className="ws-back" onClick={()=>resume(inProgress.value)}>Resume last private chat →</button>}
   {!id&&!!assigned.length&&!intent&&<div className="ws-idea"><label>Start a private chat
    <select className={button} aria-label="Choose chat project" value="" onChange={e=>choose(e.target.value,'workshop')}>
      <option value="" disabled>Choose a project…</option>{assigned.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}
    </select></label></div>}
   {grouped.map(g=>
    <details className="sw-group" key={g.key}><summary>{g.rows[0].project.project_name} · {g.title} · {g.rows.length} waiting</summary>
     <button className={button} onClick={()=>choose(g.rows[0].project.project_id,'plan')}>Review shared decision</button>
     <Tasks items={g.rows} mode={mode} open={open}/>
    </details>)}
   {manager&&id&&<ManagerFlow key={id} id={id} refresh={refresh} release={()=>navigate('Operations')} openWork={c=>open([mode,id,c.kind,c.id].join('/'))}/>}
   <details className="sw-group"><summary>Workshop tools</summary><div className="ws-actions">{options.filter(([key])=>!id||key!=='plan').map(([key,label])=><button type="button" key={key} onClick={()=>go(key)}>{label}</button>)}</div>
    <div className="ws-shortcuts"><button onClick={()=>navigate('Work chat')}>Find an assignment ↗</button>
    {mine?<><button onClick={()=>navigate('Content')}>Content ↗</button><button onClick={()=>navigate('Calendar')}>Content calendar ↗</button></>:manager?<><button onClick={()=>navigate('Review')}>Review inbox ↗</button><button onClick={()=>navigate('Results')}>Performance ↗</button><button onClick={()=>navigate('Operations')}>Release checks ↗</button></>
    :<button onClick={()=>navigate(mode==='design'?'Assets':'Calendar')}>{mode==='design'?'Linked designs':'Content calendar'} ↗</button>}</div>
   </details>
   {!assigned.length&&<p>No assigned projects yet. {manager?'Open Projects to check project setup.':'Ask a manager to check your project access.'}</p>}
   {intent&&<div className="ws-panel"><h2>Choose a project for {options.find(o=>o[0]===intent)?.[1]}</h2>
    <div className="ws-actions">{assigned.map(p=><button key={p.project_id} onClick={()=>choose(p.project_id,manager&&['group','draft'].includes(intent)&&['discovery','plan'].includes(p.intake)?'plan':intent)}>{p.project_name}</button>)}
    <button onClick={()=>request('')}>Cancel</button></div></div>}
   {manager&&!mine&&<p className="ws-summary">{items.filter(r=>r.review).length} awaiting review · {items.filter(r=>r.assignment).length} need an owner · {items.filter(r=>r.verification).length} need verification</p>}
   {items.length?<Tasks items={more?items:items.slice(0,4)} open={open} mode={mode}/>:<p role="status">{mine?'No pending personal or shared work.':'No queued actions. Start an idea in chat or browse Project Work.'}</p>}
   {items.length>4&&<button className="ws-back" onClick={()=>expand(!more)}>{more?'Show less':'Show all '+items.length+' items'}</button>}
   {finished.length>0&&<details className="ws-panel">
    <summary>Completed stages · {finished.length} {finished.length===1?'record':'records'}</summary>
    {finished.map(r=><button type="button" key={r.key} className="ws-task" onClick={()=>open(r.key)}>
      <span><small>{r.project.project_name}</small><strong>{r.card.title}</strong>
       <small>{r.done?'Completed':r.card.approved?'Approval complete':'Copy approved'} · {r.status}</small></span>
      <span>Open →</span>
    </button>)}
   </details>}
   <TeamHandoffs rows={rows} mode={mode} select={open}/>

  </div>}
  {id&&(!panel||topic)&&<Conversations {...{id,mode,revision}} open={resume}/>}
 </div>
}

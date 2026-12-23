import {dayKey,firstWeek} from '../data/teamQueue.js'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {createContextChatRunnerRepository} from '../data/contextChatRunnerTransport.js'
import {modelFor} from '../data/teamWorkshop.js'
import {assignmentBlock,questions,foundation,statuses,steps,actions,proposedPlan,proposeSummary,discoveryGaps,discoverySaved,openingPanel,researchPrompt,applyResearch,schedule,canBatch,pageProgress,plusDays} from '../data/sphereProduction.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import './sphereProduction.css'

const btn='workspace-button',main=btn+' workspace-button-primary'
const toggle=(values,k)=>values.includes(k)?values.filter(v=>v!==k):[...values,k]
const clip=(s,n)=>s?.length>n?s.slice(0,n)+'…':s
const label=s=>s?.replaceAll('_',' ')
const panels=['Discovery','Execution plan','Milestones','Page batches','History']
export function ManagerResearch({project,prompt,answer,planning,label}){
 const [thread]=useState(()=>planning?crypto.randomUUID():project)
 const kind=planning?'workshop_manager':'guideline_general'
 const [state,load]=useState(null),[busy,spin]=useState(false),[error,fail]=useState('')
 const model=modelFor(state?.models,prompt)
 const request=useRef(null)
 async function call(action,input={}){
  const {data,error}=await supabase.rpc('team_work_collaboration',{p_project:project,p_kind:kind,p_source:thread,p_action:action,p_input:input})
  if(error)throw error
  return data
 }
 async function read(){
  const data=await call('read')
  load(data)
  return data
 }
 async function send(){
  if(busy)return
  spin(true);fail('')
  try{
   if(!state){await read();return}
   const key=JSON.stringify([model,prompt,state.stamp])
   if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()}
   const {id}=request.current
   const job=await call('prepare',{id,body:prompt,stamp:state.stamp,model})
   await createContextChatRunnerRepository(supabase).run({team_work:{kind,source_id:thread},message_id:job.message_id,
     ...(job.replay?{recover_only:true}:{dispatch_request_id:job.dispatch_request_id,model_configuration_id:model})},{organizationId:job.organization_id})
   const latest=await read()
   const text=latest.questions.find(q=>q.message_id===job.message_id)?.answer
   if(!text)throw Error(planning?'Check the saved reply in project conversations.':'Check the saved reply in the brand assignment before retrying.')
   request.current=null
   answer(text)
  }catch(e){fail(e.message)}finally{spin(false)}
 }
 return <>
  {state&&!model&&<p>No approved assistant available.</p>}
  <button type="button" className={btn} disabled={busy||!!state&&(!model||prompt.length>4000)} onClick={send}>{busy?'Checking…':state?(planning?label||'Generate assignments with Anka':'Ask Anka to fill gaps'):'Check AI access'}</button>
  {prompt.length>4000&&<p>Shorten the question to 4,000 characters before sending.</p>}
  {error&&<p role="alert">{error}</p>}
 </>
}
function Research({s,d,edit,team}){
 const [page,pick]=useState(''),[locale,location]=useState(''),[body,type]=useState(null)
 const source=s.cards.find(c=>c.id===page)
 const proposed=researchPrompt(d,s,!!source)
 const text=body??proposed
 const answer=value=>{edit(applyResearch(d,value));type(null)}
 return <section className="sp-inset">
  <h4>Fill unanswered questions</h4>
  <p>Review the request first. Exclude confidential material. AI suggestions stay in the draft until reviewed. Existing AI usage controls apply.</p>
  {!team&&<label>Evidence source<select value={page} onChange={e=>{pick(e.target.value);type(null)}}><option value="">Project evidence only</option>
   {s.cards.filter(c=>c.page?.revision).map(c=><option key={c.id} value={c.id}>Web research · {c.title}</option>)}</select></label>}
  {source&&<label>Market and language<input value={locale} onChange={e=>location(e.target.value)} placeholder="Birmingham, UK · English"/></label>}
  {team?<><p>Use the team’s private brand conversation. For external evidence, attach source notes or use the website research tool in the project workspace.</p>
   <textarea aria-label="Research request" rows={7} value={text} onChange={e=>type(e.target.value)}/>
   <ManagerResearch project={s.project} prompt={text} answer={answer}/></>:
   (!source||locale.trim().length>=2)&&<ProjectSharedAiAction key={page+locale+s.revision} scope={{projectId:s.project,organizationId:s.org,channel:source?'website':'project'}}
    actorId={s.actor} requestKey={'discovery-'+s.revision} requestLabel="Review this shared research request. Remove private details before sending."
    input={source?{kind:'page_research',page_id:page,expected_revision:source.page.revision,locale:locale.trim()}:{}} initialPrompt={text}
    onAnswer={r=>answer(r.body)}/>}
  {d.research&&<details open><summary>Latest proposal · check evidence before confirming</summary><p className="sp-copy">{d.research}</p></details>}
 </section>
}

export function Discovery({s,d,edit,team,goalFirst}){
 const [ask,show]=useState(false)
 const field=(k,title,rows=2)=><label>{title}<textarea rows={rows} maxLength={k==='notes'?6000:3000} value={d[k]||''} onChange={e=>edit({[k]:e.target.value})}/></label>
 function question([key,title,hint]){
  return <div key={key} className="sp-question"><label>{title}
    <textarea rows={2} maxLength={1100} value={d.answers[key]||''} placeholder={hint} onChange={e=>edit({answers:{...d.answers,[key]:e.target.value},status:{...d.status,[key]:e.target.value?'Proposed':'Unknown'}})}/></label>
   <div><label>Evidence<select value={d.status[key]||'Unknown'} onChange={e=>edit({status:{...d.status,[key]:e.target.value}})}>
     {statuses.map(st=><option key={st}>{st}</option>)}</select></label>
    <input maxLength={380} aria-label={'Source for '+title} placeholder="Source and date" value={d.sources[key]||''} onChange={e=>edit({sources:{...d.sources,[key]:e.target.value}})}/></div>
  </div>
 }
 return <>
  <div className="sp-inset"><strong>Existing Project Brief</strong><p className="sp-copy">{s.brief||'No business brief saved yet.'}</p>
   {s.guide&&<details><summary>Figma brand guidance · {s.brand}</summary><p className="sp-copy">{s.guide}</p></details>}
   <p>Keep original answers. Flag conflicts, separate planned offers and leave unknowns blank. Only the team summary and milestone notes go into assignments.</p></div>
  {field('notes','Questionnaire, call notes or research excerpts · management only',4)}
  {questions.slice(0,8).filter(([key])=>!goalFirst||key!=='goal').map(question)}
  {goalFirst&&<label>Goal evidence<select value={d.status.goal||'Unknown'} onChange={e=>edit({status:{...d.status,goal:e.target.value}})}>{statuses.map(st=><option key={st}>{st}</option>)}</select></label>}
  <details><summary>Optional service questions</summary>{questions.slice(8).map(question)}</details>
  <button type="button" className={btn} onClick={()=>show(!ask)}>{ask?'Close research':'Review AI research request'}</button>
  {ask&&<Research {...{s,d,edit,team}}/>}
  <details><summary>Brand Foundation · seven proposed fields</summary>
   <p>Review the proposal against the existing foundation. Include approved wording in the team summary. This does not replace signed-off guidance.</p>
   {foundation.map(f=><label key={f}>{f}<textarea value={d.foundation[f]||''} maxLength={800} onChange={e=>edit({foundation:{...d.foundation,[f]:e.target.value}})}/></label>)}
  </details>
  <button type="button" className={btn} onClick={()=>{
   const v=[proposeSummary(d),...foundation.filter(f=>d.foundation[f]).map(f=>f+' — '+d.foundation[f])].filter(Boolean).join('\n')
   if(v&&(!d.summary||window.confirm('Replace the draft summary with the current confirmed answers and foundation?')))edit({summary:v.slice(0,3000)})
  }}>Draft team summary from confirmed answers and foundation</button>
  {field('summary','Team summary · shared on M1 approval',6)}
  <label>Decision maker<input maxLength={130} value={d.approver} onChange={e=>edit({approver:e.target.value})}/></label>
 </>
}

export function Plan({s,d,edit,submit,dirty,queueRows=[]}){
 const [selected,select]=useState([]),[writer,setWriter]=useState('')
 const execs=s.writers.filter(w=>!w.manager)
 const defaultName=execs.length===1?execs[0].name:'Shared managers'
 const [due,setDue]=useState(plusDays(d.start<dayKey()?dayKey():d.start,6))
 const [full,expand]=useState(false)
 const [lead,setLead]=useState('')
 const dates=new Map(queueRows.map(r=>[r.kind+'/'+r.sourceId,r.card]))
 const inventory=s.cards.filter(c=>!c.version&&!c.writer&&!c.revision&&['page','activity','brand'].includes(c.type)).map(c=>{
   const item=dates.get(c.kind+'/'+c.id)
   const card={...c,date:item?.calendar_date||c.date,channel:c.channel||item?.channel}
   return {...card,reason:assignmentBlock(card,d.tracks,!s.decisions[1])}
 })
 const eligible=inventory.filter(c=>!c.reason)
 const unavailable=inventory.filter(c=>c.reason)
 const reasons=[...new Set(unavailable.map(c=>c.reason))]
 const week=firstWeek(eligible,dayKey())
 const shown=full||!week.length?eligible:eligible.filter(c=>week.includes(c)||selected.includes(c.id))
 const hiddenCount=selected.length-eligible.filter(c=>selected.includes(c.id)).length
 const assignee=writer||(execs.length===1?execs[0].id:null)
 const workload=s.cards.filter(c=>assignee&&c.writer===assignee&&!c.approved)
 const deadline=c=>lead&&c.date?plusDays(c.date,-Number(lead)):due
 const items=eligible.filter(c=>selected.includes(c.id)).map(c=>({kind:c.kind,id:c.id,writer,due:deadline(c)}))
 const pages=s.cards.filter(c=>c.kind==='page')
 const website=d.tracks.includes('website')
 const needs=discoveryGaps(d)
 const revise=!s.decisions[1]||JSON.stringify(s.active)!==JSON.stringify(d)
 const possible=!!(discoverySaved(s)&&d.tracks.length&&(!website||d.models.length)&&!needs.length)
 const gap=!!hiddenCount||items.some(i=>!i.due)||d.tracks.some(track=>!s.services.some(service=>service.id===track))
 const overdue=items.filter(i=>i.due<dayKey()).length
 const late=eligible.filter(c=>selected.includes(c.id)&&c.date&&deadline(c)>c.date).length
 const confirmBatch=<div className={selected.length?'sp-confirm':''}>
   {selected.length>0&&<p aria-live="polite">{items.length} selected · {s.writers.find(w=>w.id===assignee)?.name||defaultName} · {assignee?workload.length+' open':'Shared workload'} · {items.filter(i=>i.due<dayKey()).length} past due</p>}
   {hiddenCount>0&&<p role="alert">{hiddenCount} selections unavailable. Restore scope or <button type="button" onClick={()=>select(items.map(i=>i.id))}>remove unavailable items</button>.</p>}
   <button type="button" className={main} disabled={!!gap||items.length>50||(revise?!possible:!items.length||dirty)}
     onClick={()=>submit(revise?'activate':'assign',{...(revise?{draft:d}:{}),items},(revise?'Approve scope and activate this production plan?':'Apply assignments?')+' '+items.length+' new assignments. No publication.')}>
     {revise?'Approve M1 and activate':'Assign selected work'}</button>
 </div>
 return <>
  <p>Content &amp; marketing · {defaultName}. {s.designers.length===1?'Approved design briefs go directly to the project designer.':''}</p>
  <p>Use the active service scope. Add new services and pages through project setup. Existing assignments and approvals are preserved.</p>
  <div className="sp-line">{s.services.map(t=><label className="sp-option" key={t.id}><input type="checkbox" checked={d.tracks.includes(t.id)}
    onChange={()=>edit({tracks:toggle(d.tracks,t.id)})}/>{t.name}</label>)}</div>
  {!s.services.length&&<p>Activate services in project setup before M1. Discovery can be saved now.</p>}
  <label>Planning start<input type="date" value={d.start} onChange={e=>edit({start:e.target.value})}/></label>
  <div className="sp-grid">{schedule(s,d).map(t=><div key={t.key}>
    <strong>{steps[t.key]?'M'+t.key+' · ':''}{t.label}</strong><p>{t.who} · {t.due}</p></div>)}</div>
  <p>Suggested milestone dates. Review brand direction, then the visual identity, before approving the sitemap and SEO. Approved copy is required before design handoff.</p>
  {website&&<fieldset><legend>Reference pages · choose one or two for M5</legend>
    {pages.map(c=><label className="sp-option" key={c.id}><input type="checkbox" checked={d.models.includes(c.id)}
      disabled={!d.models.includes(c.id)&&d.models.length>=2} onChange={()=>edit({models:toggle(d.models,c.id)})}/>{c.title} · {c.page?.path}</label>)}
    {!pages.length&&<p>Add a homepage and representative service page in the sitemap first.</p>}
  </fieldset>}
  {d.tracks.some(track=>!s.services.some(service=>service.id===track))&&<p role="alert">A previously selected service is inactive. Review project setup before assigning.</p>}
  {unavailable.length>0&&<details><summary>{unavailable.length} unavailable · {reasons.join(' / ')}</summary>
   {reasons.map(reason=><details key={reason}><summary>{reason}</summary>{unavailable.filter(c=>c.reason===reason).map(c=><p key={c.id}>{c.title}</p>)}</details>)}
  </details>}
  <details><summary>Add from inventory · {eligible.length} available records</summary>
   <p>Check existing calendar dates before assignment. A due date here is an internal deadline. It will not schedule publication.</p>
   <div className="sp-line"><label>Writer<select value={writer} onChange={e=>setWriter(e.target.value)}><option value="">Automatic · {defaultName}</option>{s.writers.map(w=><option key={w.id} value={w.id}>{w.name}{w.manager?' · can approve own copy':''}</option>)}</select></label>
    <label>Editorial deadline<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label></div>
   <button type="button" className={btn} onClick={()=>select(items.length?[]:eligible.slice(0,50).map(c=>c.id))}>{items.length?'Clear selection':'Select up to 50'}</button>
   {!!week.length&&<button type="button" className={btn} onClick={()=>{select(week.map(c=>c.id));setLead('2');expand(false)}}>Select first upcoming week · {week[0].date} · {week.length}</button>}
   <label>Deadline for dated work<select value={lead} onChange={e=>setLead(e.target.value)}>
    <option value="">Use editorial deadline</option>{[1,2,3,7].map(n=><option key={n} value={n}>{n} days before target</option>)}
   </select></label>
   {late>0&&<p role="alert">{late} deadlines fall after the planned activity. Check dates before assigning.</p>}
   {items.length>50&&<p role="alert">Choose up to 50 per batch.</p>}
   {overdue>0&&<p role="alert">{overdue} deadlines are already past. Adjust before confirming.</p>}
   {eligible.length>week.length&&week.length>0&&<button className={btn} type="button" onClick={()=>expand(!full)}>{full?'Show first week':'Show all eligible work'}</button>}
   {!!selected.length&&confirmBatch}
   {shown.map(c=><label className="sp-option" key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={()=>select(toggle(selected,c.id))}/>{c.title} · {c.channel||c.kind} {c.date&&'· Target '+c.date} {selected.includes(c.id)&&'· Due '+(deadline(c)||'missing')}</label>)}
  </details>
  {!selected.length&&confirmBatch}
  <div className="sp-inset"><strong>Manager review · {d.approver||'Decision maker missing'}</strong>
   <details><summary>Team summary</summary><p className="sp-copy">{d.summary||'Prepare the team summary in Discovery.'}</p></details>
   <p>{s.cards.length} existing records · {items.length} new assignments · {s.designers.length} design contributors</p>
   {needs.length>0&&<p>Complete in Discovery · {needs.join(' / ')}</p>}
   {Object.values(d.status).some(t=>t==='Proposed'||t==='Conflicting')&&<p>Check assumptions and conflicts before approval. Private intake answers stay here.</p>}
   {revise&&<p>Activating applies the ordered workflow to the selected services, including existing work. Changed shared inputs reopen affected milestone reviews. Existing releases stay untouched.</p>}

  </div>
 </>
}
export function Decisions({s,submit,focus,note}){
 const [notes,edit]=useState(focus&&note?{[focus]:note.slice(0,2000)}:{})
 const d=s.decisions
 const website=s.active.tracks?.includes('website')
 const ready3=d[3]&&d[3].brand===s.brand&&s.brand!=='changed'
 const modelOk=s.active.models?.every(k=>s.referenceState?.[k])
 const current5=ready3&&modelOk&&s.active.models.every(k=>s.referenceState[k]===d[5]?.models?.[k])
 return <>
  <p>Only major decisions belong here. Review the underlying work first. Notes are shared with the team. Recording a decision never publishes a page.</p>
  {['2','3',...(website?['4','5']:[])].map(k=>{
   const blocked=k==='3'&&(!d[2]||s.brand==='changed')||k==='4'&&(!d[2]||!ready3)||k==='5'&&(!ready3||!d[4]||!modelOk)
   const current=k==='3'?ready3:k==='5'?current5:d[k]
   return <details key={k} className="sp-inset" open={focus===k||undefined}>
    <summary>M{k} · {steps[k]} · {current?'Reviewed':blocked?'Waiting':d[k]?'Changed':'Ready for review'}</summary>
    <p>{actions[k]}</p>
    {k==='3'&&<p>Review the Figma logo variants, colour palette, typography, reusable components and export rights. For an existing supplied identity, record its source and usage rights.</p>}
    {k==='2'&&s.active.research&&<p className="sp-copy">{s.active.research}</p>}
    {k==='3'&&<p>Brand source · {s.brand} · {s.guide||'Record the supplied identity reference in your decision.'}</p>}
    {k==='4'&&s.cards.filter(c=>c.kind==='page').map(c=><p key={c.id}>{c.title} · {c.page?.mode} · {c.page?.targets?.map(t=>t.query).join(', ')}</p>)}
    {k==='5'&&s.cards.filter(c=>s.active.models.includes(c.id)).map(c=><p key={c.id}>{c.title} · {s.referenceState?.[c.id]?'Approved':'Needs approved work'}</p>)}
    {d[k]&&<p className="sp-copy">{d[k].note}</p>}
    {blocked?<p>{k==='3'?(!d[2]?'Approve M2 first.':<>M2 recorded. Review the changed visual identity, then refresh this plan. <button type="button" className={btn} onClick={()=>{
      const desk=document.getElementById('brand-'+s.project)
      if(desk){desk.open=true;desk.scrollIntoView({block:'start'});desk.querySelector('summary')?.focus()}
      else document.querySelector('[aria-label="Website delivery"]')?.scrollIntoView({block:'start'})
     }}>Review changed frames</button></>):k==='4'?'Approve brand direction and the current visual identity first.':'Complete M3 and M4 and approve all reference designs first.'}</p>:<>
     <label>Decision and evidence<textarea value={notes[k]||''} maxLength={2000} onChange={e=>edit({...notes,[k]:e.target.value})}/></label>
     <button type="button" className={btn} disabled={(notes[k]||'').trim().length<6}
      onClick={()=>submit('decide',{milestone:k,note:notes[k]},'Record M'+k+' approval? Dependent approvals will need a fresh review.')}>Approve M{k}</button>
    </>}
   </details>
  })}
  {website&&<p>M6 · Select checked versions in Page batches. M7 · Use the existing release controls, then verify the live page and SEO.</p>}
 </>
}
function ReviewCopy({s,submit}){
 const candidates=s.cards.filter(c=>c.kind==='page'&&c.ready&&c.version&&!c.copy&&!c.approved&&!c.changes&&c.requiresDesign&&!c.dependency&&!c.visualWait)
 const [rows,set]=useState([]),[busy,spin]=useState(false),[error,fail]=useState('')
 if(!s.decisions[4]||!candidates.length)return null
 async function load(){
  spin(true);fail('')
  try{
   const list=[]
   for(const c of candidates.slice(0,30)){
    const {data,error}=await supabase.rpc('project_role_work',{p_project:s.project,p_action:'read',p_kind:c.kind,p_source:c.id})
    if(error||!data?.manager||data.version!==c.version)throw Error('Work changed. Refresh and review again.')
    list.push({...data,id:c.id,selected:false,route:data.designer||(data.designers?.length===1?data.designers[0].id:'')})
   }
   set(list)
  }catch(e){fail(e.message)}finally{spin(false)}
 }
 function edit(row,patch){set(rows.map(r=>r.id===row.id?{...r,...patch}:r))}
 const items=rows.filter(r=>r.selected).map(r=>({id:r.id,version:r.version,design:r.design?.id||null,designer:r.route}))
 return <details className="sp-inset">
  <summary>Editorial handoff · {candidates.length} submissions</summary>
  <p>Review exact wording and route the selected versions to design in one decision. Changes or a missing reviewer stop the entire group.</p>
  <button type="button" className={btn} disabled={busy} onClick={load}>{busy?'Opening copy…':'Review up to 30 submissions'}</button>
  {error&&<p role="alert">{error}</p>}
  {rows.map(r=><div key={r.id} className="sp-inset">
   <strong>{r.title} · v{r.number}</strong>
   <p className="sp-copy">{r.copy}</p>
   <p className="sp-copy">{[r.detail?.seo_title,r.detail?.seo_description,r.detail?.cta,r.detail?.instructions].filter(Boolean).join('\n')}</p>
   {!r.designer&&<label>Designer<select value={r.route} onChange={e=>edit(r,{selected:false,route:e.target.value})}>
    <option value="">Choose designer</option>{r.designers?.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
   <label className="sp-option"><input type="checkbox" disabled={!r.route} checked={r.selected} onChange={()=>edit(r,{selected:!r.selected})}/>I reviewed this wording for design</label>
  </div>)}
  {!!rows.length&&<button type="button" className={btn} disabled={!items.length||busy} onClick={()=>submit('copy_batch',{items},'Approve '+items.length+' copy versions and send them to design?')}>Approve and route · {items.length}</button>}
 </details>
}
export function Batches({s,submit,team,openWork}){
 const [ids,set]=useState([])
 const pages=s.cards.filter(c=>c.kind==='page')
 const list=pages.filter(c=>ids.includes(c.id)&&canBatch(c))
 const d=s.decisions
 return <>
  <ReviewCopy {...{s,submit}}/>
  <p>One record per page · {pages.filter(c=>pageProgress(c,d).startsWith('Verified')).length} of {pages.length} verified. A new package needs a new decision.</p>
  <p>Search intent → copy → design brief → media and Figma → draft → QA and SEO → batch review → authorized release → monitoring</p>
  {pages.map(c=>{
   const ready=canBatch(c)&&!!d[5]&&d[6]?.[c.id]?.package!==c.delivery?.package
   return <div key={c.id} className="sp-inset">
    <label className="sp-option"><input type="checkbox" checked={ids.includes(c.id)} disabled={!ready||ids.length>=30&&!ids.includes(c.id)}
     onChange={()=>set(toggle(ids,c.id))}/><strong>{c.title}</strong></label>
    <p>{c.page?.path} · {pageProgress(c,d)}</p>
    <small>{c.page?.mode} · {c.copy?'Copy approved':'Copy pending'} · {c.approved?'Work approved':'Review pending'} · {c.delivery?.package?.slice(0,10)||'Awaiting package'}</small>
    <div className="sp-line">{team?<button className={btn} type="button" onClick={()=>openWork(c)}>Open assignment</button>:<>
     <a href={pageWorkspacePath(s.project,c.id,'content')}>Open page</a>
     <a href={'/sphere/workspace/projects/'+s.project+'?tab=overview&settingsView=connectors#delivery-'+c.id}>Draft and release checks</a>
    </>}</div>
   </div>
  })}
  <button className={main} type="button" disabled={!list.length} onClick={()=>submit('batch',{items:list.map(c=>({id:c.id,package:c.delivery.package}))},'Confirm M6 for these exact versions? No publishing.\n'+list.map(c=>c.title).join('\n'))}>Approve M6 · {list.length} pages</button>
  <details><summary>Other work · {s.cards.length-pages.length} records</summary>
   {s.cards.filter(c=>c.kind!=='page').map(c=><p key={c.id}>{c.title} · {pageProgress(c,d)} {team&&<button type="button" className={btn} onClick={()=>openWork(c)}>Open</button>}</p>)}
  </details>
 </>
}

export default function SphereProduction({id,team=false,refresh,openWork,expanded=false,focus,queueRows,onIntake}){
 const [visible,toggleOpen]=useState(expanded),unsaved=useRef(false)
 return <section className="sp-work workspace-card">
  <div className="sp-line"><div><h2>Discovery & production plan</h2><p>Start with the discovery document, then approve the execution plan.</p></div>
   <button type="button" className={btn} aria-expanded={visible} onClick={()=>{if(!visible||!unsaved.current||window.confirm('Close and discard unsaved changes?')){unsaved.current=false;toggleOpen(!visible)}}}>{visible?'Collapse plan':'Open discovery & plan'}</button></div>
  {visible&&<Planner key={id} {...{id,team,refresh,openWork,unsaved,expanded,focus,queueRows,onIntake}}/>}
 </section>
}
function Planner({id,team,refresh,openWork,unsaved,expanded,focus,queueRows,onIntake}){
 const [s,set]=useState(null),[d,change]=useState(null),[panel,tab]=useState(0)
 const [busy,spin]=useState(false),[error,fail]=useState(''),[message,say]=useState(''),[dirty,mark]=useState(false)
 const lock=useRef(false),attempt=useRef(null),alive=useRef(false)
 async function read(){
   const {data,error}=await supabase.rpc('sphere_production',{p_project:id})
   if(error||data?.project!==id)throw Error(error?.message||'Manager access required.')
   if(alive.current){
    if(!s)tab(focus==='0'?0:focus==='1'&&discoverySaved(data)?1:['6','7'].includes(focus)&&data.decisions?.[1]?3:openingPanel(data,expanded))
    set(data);change(proposedPlan(data));mark(false)
    onIntake?.(data.decisions?.[1]?'active':discoverySaved(data)?'plan':'discovery')
   }
 }
 useEffect(()=>{
  alive.current=true
  read().catch(e=>{if(alive.current)fail(e.message)})
  return()=>{alive.current=false}
 },[id])
 useEffect(()=>{
  unsaved.current=dirty
  if(!dirty)return
  function warn(e){e.preventDefault();e.returnValue=''}
  window.addEventListener('beforeunload',warn)
  return()=>window.removeEventListener('beforeunload',warn)
 },[dirty])
 async function submit(action,fields={},confirm){
  if(lock.current||confirm&&!window.confirm(confirm))return
  spin(true);lock.current=true;fail('');say('')
  try{
   if(action!=='read'){
    const input={revision:s.revision,stamp:s.stamp,...fields}
    const key=JSON.stringify([id,action,input])
    if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
    const {error}=await supabase.rpc('sphere_production',{p_project:id,p_action:action,p_input:{...input,request:attempt.current.id}})
    if(error)throw error
    say(action==='draft'?'Discovery draft saved.':'Decision saved. No publication was requested.')
   }
   await read()
   attempt.current=null
   if(action==='activate')tab(2)
   if(!['draft','read'].includes(action))refresh?.()
  }catch(e){if(alive.current)fail(e.message)}
  finally{lock.current=false;if(alive.current)spin(false)}
 }
 const edit=fields=>{change(prev=>({...prev,...fields}));mark(true);say('')}
 const active=!!s?.decisions?.[1]
 const saved=!!s&&discoverySaved(s)
 const gaps=d?discoveryGaps(d):[]
 const pending=!active&&!saved
 return <fieldset disabled={busy} className="sp-body">
  <div className="sp-line">
   {s&&<strong>{s.name} · v{s.revision} · {active?'Active':'Planning'}</strong>}
   <button type="button" className={btn} onClick={()=>submit('read',{},dirty?'Discard unsaved edits and refresh?':'')}>Refresh</button>
   {s&&<button type="button" className={btn} onClick={()=>submit('draft',{draft:d})}>Save discovery draft</button>}
  </div>
  {error&&<p role="alert">{error}</p>}
  {(busy||message||dirty||!s&&!error)&&<p role="status">{busy?'Checking latest work…':message|| (dirty?'Unsaved changes · save before leaving':'Opening plan…')}</p>}
  {s&&<>
   <nav className="sp-line" aria-label="Production plan sections">{panels.map((v,i)=><button type="button" className={btn} key={v} disabled={!active&&(i===2||i===3||i===1&&(pending||dirty&&panel===0))} aria-pressed={i===panel} onClick={()=>tab(i)}>{v}</button>)}</nav>
   {panel===0&&<>
     <div className="sp-inset">
      <strong>Phase 0 · Project discovery</strong>
      <p>{active?'The approved plan stays in use while you edit.': 'Save your answers before setting up work. Production starts after manager approval at M1.'}</p>
      <p>{gaps.length?'Still needed · '+gaps.join(' · '):dirty?'Save these answers to continue.':'Core answers saved. Review any AI proposals before approval.'}</p>
     </div>
     <Discovery {...{s,d,edit,team}}/>
     <div className="sp-line">
      <button type="button" className={btn} disabled={!dirty} onClick={()=>submit('draft',{draft:d})}>Save answers</button>
      {saved&&!dirty&&!s.services.length&&<p>Next, add services in project setup. You can then approve M1.</p>}
      {saved&&!dirty&&!!s.services.length&&<button type="button" className={main} onClick={()=>tab(1)}>Review execution plan →</button>}
     </div>
   </>}
   <div hidden={panel!==1}><Plan queueRows={queueRows} key={s.revision} {...{s,d,edit,submit,dirty}}/></div>
   {[2,3].includes(panel)&&dirty&&<p>Save your intake first. Approvals use the last activated plan.</p>}
   {panel===2&&!dirty&&(active?<Decisions focus={focus} key={s.revision} {...{s,submit}}/>:<p>Approve the execution plan at M1 to start.</p>)}
   {panel===3&&!dirty&&<Batches key={s.revision} {...{s,submit,team,openWork}}/>}
   {panel===4&&<><p>Last 20 revisions · {s.cards.filter(c=>c.version&&!c.revision).length} existing briefs without an assignment row are protected from duplicate creation.</p>
     {s.history.map(h=><div key={h.revision} className="sp-inset"><strong>v{h.revision} · {label(h.operation)}</strong> · {new Date(h.created_at).toLocaleString()}<p>{clip(h.summary,400)}</p></div>)}</>}
  </>}
 </fieldset>
}

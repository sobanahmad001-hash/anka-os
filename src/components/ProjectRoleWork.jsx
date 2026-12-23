import PrivateDraft from './PrivateDraft.jsx'
import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {useAuth} from '../context/AuthContext'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import ProjectDesignQueues from '../apps/ProjectDesignQueues'

import CreativePreview from './CreativePreview.jsx'
import WorkChecks from './WorkChecks.jsx'
import {useWorkingDraft} from '../hooks/useWorkingDraft.js'
import {useWorkTools} from '../hooks/workTools.js'
import {briefFields,proposalFields,selectionFor,proposedText} from '../data/editorProposal.js'
import './briefEditor.css'

const lanes = ['content','design','marketing']
const button = 'workspace-button'
const field = 'block w-full my-1 rounded border p-2 bg-transparent'
const box = 'workspace-card my-3 p-4'
const names = {page:'Website page',guideline_general:'Brand guidelines',project_task:'Calendar entry',engagement_work_item:'Calendar entry'}
const label = value => value.charAt(0).toUpperCase()+value.slice(1)
async function rpc(name, args) {
  const {data,error} = await supabase.rpc(name,args)
  if (error) throw new Error(error.message)
  return data
}
const work = (project,action,args={}) => rpc('project_role_work',{p_project:project,p_action:action,...args})
function useLoad(load,deps) {
  const [state,set] = useState(null)
  const [cycle,reload] = useState(0)
  const key=JSON.stringify([...deps,cycle])
  useEffect(()=>{
    let live=true
    load().then(data=>{if(live)set({key,data})}).catch(e=>{if(live)set({key,error:e.message})})
    return ()=>{live=false}
  },[key])
  return [state?.key===key?state:null,()=>reload(n=>n+1)]
}
function Feedback({result}) {
  if(!result)return <p role="status">Loading…</p>
  return result.error?<p role="alert">{result.error}</p>:null
}

export function Brief({project,kind,id,onSaved,embedded=false}) {
  const [result,reload]=useLoad(()=>work(project,'read',{p_kind:kind,p_source:id}),[project,kind,id])
  const [decision,report]=useState(null)
  const receipt=useRef(null)
  useEffect(()=>{
    if(decision?.review)receipt.current?.scrollIntoView?.({block:'center'})
  },[decision])
  const {nextReview}=useWorkTools()
  const scope=JSON.stringify([project,kind,id])
  return <>
    {decision?.scope===scope&&<div ref={receipt} className="be-row be-confirm workspace-action-success" role="status">
      <strong>{decision.message}</strong>
      {decision.review&&nextReview&&<button className={button} onClick={nextReview}>Next review →</button>}
    </div>}
    <Feedback result={result}/>{result?.data&&<BriefForm key={result.data.version||'new'} {...{project,kind,id,embedded}} record={result.data}
      onSaved={action=>{
        const message={save:'Draft saved',submit:'Submitted',assign:'Designer assigned',approve_copy:'Copy approved for design',approve_route:'Copy approved and assigned for design',review:'Approved',changes_copy:'Copy changes requested',changes_design:'Design changes requested'}[action]
        report(message?{scope,message,review:!['save','submit'].includes(action)}:null)
        reload()
        onSaved?.()
      }}/>}
  </>
}

function Compare({title,before,after,labels=['Current','Proposed']}) {
  return <div className="be-compare">
    <strong>{title}</strong>
    <div>{[before,after].map((text,i)=><div key={labels[i]}><small>{labels[i]}</small><p>{text||'—'}</p></div>)}</div>
  </div>
}

function CopyHistory({project,kind,id,record}){
  const [opened,show]=useState(false)
  return <details onToggle={e=>show(e.currentTarget.open)}>
    <summary>Compare saved copy</summary>
    {opened&&<SavedCopies {...{project,kind,id,record}}/>}
  </details>
}

function SavedCopies({project,kind,id,record}){
  const [result]=useLoad(()=>rpc('team_work_collaboration',{
    p_project:project,p_kind:kind,p_source:id,p_action:'history',
  }),[project,kind,id,record.version])
  const [choice,choose]=useState('')
  if(!result)return <p role="status">Loading saved versions…</p>
  if(!Array.isArray(result.data?.copies))return <p role="status">Copy history is unavailable. Reopen this section to retry.</p>
  const older=result.data.copies.filter(v=>v.number<record.number && typeof v.copy==='string')
  older.sort((a,b)=>b.number-a.number)
  const previous=older.find(v=>v.id===choice)||older[0]
  if(!previous)return <p>No earlier copies available.</p>
  return <>
    <label>Compare with<select value={previous.id} onChange={e=>choose(e.target.value)}>
      {older.map(v=><option key={v.id} value={v.id}>Copy v{v.number}</option>)}
    </select></label>
    <Compare title="Saved copy" labels={['Earlier · v'+previous.number,'Current · v'+record.number]} before={previous.copy} after={record.copy}/>
  </>
}

function Proposal({proposal,form,kind,range,apply,close,saveAlternative}) {
  const fields=proposalFields(proposal,kind)
  const single=fields.length===1
  const selection=single&&range?.name===fields[0][0]&&selectionFor(form,range)
  const [choice,setChoice]=useState('')
  const canAppend=single&&Boolean(form[fields[0][0]])
  const modes=[...(selection?[['selection','Replace selection']]:[]),...(canAppend?[['append','Append']]:[]),['replace',canAppend||!single?'Replace fields':'Insert']]
  const mode=modes.some(([key])=>key===choice)?choice:modes[0][0]
  const changes=fields.map(([name,title,text])=>[name,title,proposedText(form[name]||'',text,mode,range)])
  const invalid=changes.some(([name,,text])=>name==='reason'&&text.length>4000)
  return <section className="tw-suggestion be-callout" tabIndex={-1} aria-label="Review AI suggestion">
    <div className="be-row"><strong>Review suggestion</strong>
      {fields.length>0&&modes.length>1&&<select aria-label="Apply as" value={mode} onChange={e=>setChoice(e.target.value)}>
        {modes.map(([key,title])=><option value={key} key={key}>{title}</option>)}
      </select>}
    </div>
    {!fields.length&&<p>This answer has no supported fields. Try another reply.</p>}
    {changes.map(([name,title,text])=><Compare key={name} title={title} before={form[name]} after={text}/>)}
    {invalid&&<p role="alert">Change requests can contain up to 4,000 characters.</p>}
    <div className="be-row">
      <button className={primary} disabled={!fields.length||invalid} onClick={()=>apply(Object.fromEntries(changes.map(([key,,text])=>[key,text])))}>
        {fields[0]?.[0]==='reason'?'Use in change request':'Apply to draft'}
      </button>
      {saveAlternative&&fields.length>0&&<button className={button} onClick={saveAlternative}>Keep as alternative</button>}
      <button className={button} onClick={close}>Cancel</button>
    </div>
  </section>
}

const primary=button+' be-primary'
function BriefForm({project,kind,id,record,onSaved,embedded}) {
  const {suggestion,consume,registerEditor,row,knowledge}=useWorkTools()
  const email=row?.card?.email_activity||row?.card?.channel==='email'
  const saved={copy:record.copy||'',instructions:'',keywords:'',seo_title:'',seo_description:'',cta:'',needs_design:!email,...record.detail}
  const scope=['brief',project,kind,id].join('/')
  const draft=useWorkingDraft(scope+'/form',saved,record.version||'new',Boolean(record.editable))
  const design=record.design
  const feedback=useWorkingDraft(scope+'/reason','',JSON.stringify([record.version,design?.id]),Boolean(record.manager&&record.ready&&!record.approved))
  const variants=useWorkingDraft(scope+'/alternatives',[],'local')
  const {value:form,setValue:change}=draft
  const {value:reason,setValue:setReason}=feedback

  const [variant,setVariant]=useState(null)
  const [designer,setDesigner]=useState(record.designer||(record.designers?.length===1?record.designers[0].id:''))
  const [range,selectRange]=useState(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const attempt=useRef(null)
  const lock=useRef(false)
  const fields=briefFields(kind)
  const dirty=Object.keys({...form,...saved}).some(key=>saved[key]!==form[key])
  const review=Boolean(record.manager&&record.ready&&!record.approved)
  const [tab,open]=useState(review||!record.editable?'Preview':'Copy')
  const [request,showRequest]=useState(Boolean(reason))
  const noteInput=useRef(null)
  function openFeedback(){
    open('Preview')
    showRequest(true)
    requestAnimationFrame(()=>{
      noteInput.current?.focus?.({preventScroll:true})
      noteInput.current?.scrollIntoView?.({block:'center'})
    })
  }
  const [compare,showCompare]=useState(false)
  const reviewMode=tab==='Preview'
  const designNeeded=saved.needs_design
  const reviewable=design?.copy===record.version && ['ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published'].includes(design?.status)
  const copyApproved=Boolean(record.version && record.copy_approved===record.version)
  const needsApproval=designNeeded && !copyApproved && (kind==='page'||!reviewable)
  const canReview=review&&!dirty&&!draft.locked&&!feedback.locked&&!draft.conflict&&!draft.otherSession&&!feedback.otherSession
  const proposal=suggestion||variant
  const proposingReason=proposal?.target==='reason'
  const editable=Boolean(record.editable&&!draft.locked&&!draft.conflict)
  const tabs=record.editable?['Copy',...(kind==='page'?['SEO']:[]),'Design brief','Preview']:['Preview']
  const activeFields={copy:'Copy',cta:'Copy',keywords:'SEO',seo_title:'SEO',seo_description:'SEO',instructions:'Design brief'}
  const version=record.number?'Copy v'+record.number:'New copy'
  const selection=selectionFor({...form,reason},range)
  useEffect(()=>registerEditor?.(()=>({...form,selection,selectionField:selection?range.name:'copy',editable,canReview,kind})),
    [registerEditor,form,selection,range,editable,canReview,kind])

  function capture(e,name){
    const {selectionStart:start,selectionEnd:end,value}=e.target
    selectRange(start===end?null:{start,end,name,value})
  }
  function closeProposal(){
    setVariant(null)
    if(suggestion)consume()
  }
  function update(changes){
    change({...form,...changes})
    attempt.current=null
    selectRange(null)
  }
  function apply(changes){
    if(proposingReason){
      setReason(changes.reason)
      openFeedback()
    }else{
      update(changes)
      open(activeFields[Object.keys(changes)[0]])
    }
    closeProposal()
  }
  async function act(action){
    if(lock.current||draft.locked||feedback.locked||draft.conflict||draft.otherSession||feedback.otherSession)return
    lock.current=true;setBusy(true);setError('')

    try{
      const writing=['save','submit'].includes(action)
      if(knowledge?.version && ['submit','approve_copy','review'].includes(action)){
        const latest=await rpc('sphere_card_context',{p_project:project,p_kind:kind,p_source:id})
        if(latest?.knowledge?.version!==knowledge.version||latest.stale)throw Error('Project brief changed. Keep your draft and refresh the brief before review.')
      }
      const input=writing ? form : {
        design_version:designNeeded ? design?.id || null : null,
        ...(action.startsWith('changes_') && {reason:reason.trim()}),
        ...(action==='assign' && {designer,previous_designer:record.designer||null}),
        ...(action==='approve_copy'&&!record.designer&&{route_to:designer,require_route:true}),
      }
      const key=JSON.stringify([action,input,record.version])
      if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
      const outcome=await work(project,action,{p_kind:kind,p_source:id,p_previous:record.version,p_request:attempt.current.id,p_input:input})
      if(outcome?.routed){feedback.clear();return onSaved('approve_route')}
      if(writing)draft.clear()
      if(action.startsWith('changes_')||action==='review'||action==='approve_copy')feedback.clear()
      onSaved(action)
    }catch(e){
      setError(e.message)
    }finally{lock.current=false;setBusy(false)}
  }
  const status=busy?'Saving…':draft.locked?'':draft.conflict?'Version conflict':dirty?draft.stored?'Local draft saved':'Unsaved changes':record.version?'Saved':'Ready to write'
  const showDesign=design&&designNeeded
  const display=record.editable?form:saved
  const count=display.copy?.trim().split(/\s+/).filter(Boolean).length||0
  const canApprove=needsApproval?Boolean(designer):!designNeeded||reviewable
  const approveTitle=needsApproval&&!record.designer&&designer?'Approve and assign design':needsApproval?'Approve copy for design':designNeeded?'Approve copy and design':'Approve copy'
  return <section className="be workspace-card">
    {!embedded&&<header><h3>{record.title}</h3><small>{version} · {record.approved?'Approved':record.change_target?'Changes requested':record.ready?
      needsApproval?'Awaiting copy approval':designNeeded&&!record.designer?'Waiting for designer assignment':
      designNeeded&&!reviewable?'In design':'Ready for review':record.version?'Saved draft':'Ready to write'}</small></header>}
    {record.change_reason&&record.change_reason!==row?.card?.changes&&<p className="be-callout workspace-action-warning"><strong>Changes to {record.change_target}</strong> {record.change_reason}</p>}
    <div className="be-tabs be-row">
      {tabs.length>1?tabs.map(name=><button type="button" key={name} data-workshop-action={name==='Copy'?'Work':name} aria-pressed={name===tab} onClick={()=>open(name)}>{name}</button>):<strong>Preview</strong>}
      <span role="status">{status}</span>
    </div>
    <fieldset className="be-body" disabled={busy}>
      {email&&<p className="be-callout">{form.needs_design?'This separate design task blocks campaign release. Review the design requirement before submission.':'Write or paste the message here. Choose the newsletter layout after copy approval.'}</p>}
      {review&&reviewMode&&<p>Review {version} · {row?.due?'Due '+row.due:'Deadline unset'} · {design?.copy&&design.copy!==record.version?'Earlier design needs checking':designNeeded?'Design handoff required':'Copy only'}</p>}
      {draft.remote&&<PrivateDraft draft={draft}/>}
      {feedback.remote&&<PrivateDraft draft={feedback}/>}
      {(dirty||draft.conflict)&&<div>
        {draft.conflict&&<p className="be-callout workspace-action-warning">The saved version changed. Compare it with your local draft before continuing.</p>}
        <button type="button" className="be-link" aria-expanded={compare} onClick={()=>showCompare(!compare)}>{compare?'Hide comparison':'Compare changes'}</button>
        {compare&&<div>{[...fields,['needs_design','Requires design']].map(([key,title])=>form[key]!==saved[key]&&<Compare key={key} title={title} labels={['Saved version','Local draft']} before={String(saved[key]??'')} after={String(form[key]??'')}/>)}
          <div className="be-row">
            {record.editable&&<button className={button} onClick={()=>{draft.keep();showCompare(false)}}>Keep my draft</button>}
            <button className={button} onClick={()=>{if(window.confirm('Discard this local draft and load the saved version?')){draft.discard();showCompare(false)}}}>Load saved version</button>
          </div>
        </div>}
      </div>}
      {proposal&&((proposingReason?canReview:editable)?
        <Proposal key={proposal.id} {...{proposal,kind,range,apply}} form={{...form,reason}} close={closeProposal} saveAlternative={suggestion&&!variants.value.some(v=>v.id===suggestion.id)?()=>{
          variants.setValue([...variants.value,{id:suggestion.id,text:suggestion.text,target:suggestion.target}])
          closeProposal()
        }:null}/>:
        <div className="tw-suggestion be-callout" tabIndex={-1}>Resolve any edits or version conflicts and check your editing permissions before applying this suggestion. <button className={button} onClick={closeProposal}>Dismiss</button></div>)}
      {!!variants.value.length&&<details>
        <summary>Local alternatives · {variants.value.length}{!variants.stored&&' · Unsaved'}</summary>
        {variants.value.map(v=><div className="be-row be-alt" key={v.id}>
          <span>{v.text.slice(0,85)}{v.text.length>85?'…':''}</span>
          <button disabled={!!suggestion} className={button} onClick={()=>setVariant(v)}>Compare</button>
          <button className={button} onClick={()=>{if(window.confirm('Remove this local alternative?')){variants.setValue(variants.value.filter(x=>v.id!==x.id));setVariant(null)}}}>Remove</button>
        </div>)}
      </details>}
      {reviewMode?<div className="be-preview">
        {showDesign&&<>
          {design.copy!==record.version&&<p className="be-callout workspace-action-warning">This design uses an earlier or unlinked copy version.</p>}
          <CreativePreview design={design} projectId={project} kind={kind} sourceId={id}/>
          {design.note&&<p className="be-note"><strong>Designer note</strong> {design.note}</p>}
        </>}
        <article>
          <small>{dirty&&record.editable?'Local draft':version}</small>
          <p>{display.copy||'No copy yet'}</p>
          {display.cta&&<strong>{display.cta}</strong>}
        </article>
        <details>
          <summary>{kind==='page'?'SEO and design brief':'Design brief'}</summary>
          {fields.filter(([name])=>!['copy','cta'].includes(name)).map(([name,title])=><div key={name}><small>{title}</small><p>{display[name]||'—'}</p></div>)}
          <p>{display.needs_design?'Design required':'No design required'}</p>
        </details>
      </div>:<fieldset className="be-fields" disabled={!editable}>
        {fields.filter(([name])=>activeFields[name]===tab).map(([name,title])=><label key={name}>
          <span className="be-row">{title}<small>{name==='copy'?count+(count===1?' word':' words'):(form[name]||'').length+' characters'}</small></span>
          <textarea aria-label={title} rows={name==='copy'?13:name==='instructions'?9:name==='seo_description'?5:2}
            className={name==='copy'?'be-canvas':''} value={form[name]||''} onSelect={e=>capture(e,name)} onChange={e=>update({[name]:e.target.value})}/>
        </label>)}
        {tab==='Design brief'&&<label><input type="checkbox" checked={Boolean(form.needs_design)} onChange={e=>update({needs_design:e.target.checked})}/> Requires design</label>}
      </fieldset>}
      <WorkChecks form={display} record={record} kind={kind}/>
      {record.number>1&&<CopyHistory {...{project,kind,id,record}}/>}
      {record.receipt&&<details><summary>Website copy approved</summary>
        <small>Receipt {record.receipt}</small>
        {record.website_access&&record.approved&&<> · <a className="be-link" href={pageWorkspacePath(project,id,'design')+'&contentVersion='+record.version}>Open page design</a></>}</details>}
      {review&&reviewMode&&<>
        {!canReview&&<p className="be-callout workspace-action-warning">Save or discard edits before reviewing the saved version.</p>}
        <fieldset className="be-fields" disabled={!canReview}>
          {designNeeded&&record.website_access&&record.task&&<p>To reassign an existing design, use the Marketing Manager workspace.</p>}
          {needsApproval&&!record.designer&&record.designers?.length===1&&<p>Approval sends the brief directly to {record.designers[0].name}.</p>}
          {designNeeded&&(!needsApproval||record.designer||record.designers?.length!==1)&&(!record.website_access||!record.task)&&<details open={!record.designer}>
            <summary data-workshop-action="Assign">{record.designer?'Reassign designer':'Assign designer'}</summary>
            <div className="be-row">
              <label>Assigned designer<select value={designer} onChange={e=>{setDesigner(e.target.value)}}>
                <option value="">Select a designer</option>
                {record.designers?.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
              </select></label>
              {(!needsApproval||record.designer)&&<button className={button} disabled={!designer||designer===record.designer} onClick={()=>act('assign')}>Assign design</button>}
            </div>
            {needsApproval&&!record.designer&&<p>Approval sends this copy and brief to the selected designer.</p>}
            {!record.designers?.length&&<p>Add a designer to this project to route the brief.</p>}
          </details>}
          {request&&<div className="be-fields">
            <label>Change request<textarea ref={noteInput} aria-label="Change request" maxLength={4000} rows={4} value={reason} onSelect={e=>capture(e,'reason')} onChange={e=>setReason(e.target.value)} placeholder="Describe the revision needed"/></label>
            {feedback.conflict?<div className="be-callout workspace-action-warning">This note was drafted for an earlier version. Review it before sending.
              <div className="be-row"><button className={button} onClick={()=>feedback.keep()}>Keep note</button>
                <button className={button} onClick={()=>feedback.discard()}>Discard note</button></div></div>:reason&&<small>{feedback.stored?'Local note saved':'Unsaved note'}</small>}
            <div className="be-row">
              <button className={button} disabled={feedback.conflict||!reason.trim()} onClick={()=>act('changes_copy')}>Request copy changes</button>
              {designNeeded&&design?.status==='ready_for_internal_review'&&<button className={button} disabled={feedback.conflict||!reason.trim()} onClick={()=>act('changes_design')}>Request design changes</button>}
            </div>
          </div>}
        </fieldset>
      </>}
      {error&&<p role="alert">{error} <button className={button} type="button" onClick={()=>onSaved()}>Reopen saved version</button></p>}
    </fieldset>
    {review&&reviewMode&&canReview?<fieldset disabled={busy} className="be-row be-footer">
      <small>{version}{designNeeded&&reviewable&&!needsApproval&&' · Design v'+design.number}</small>
      <button className={button} data-workshop-action="Changes" aria-expanded={request} onClick={()=>request?showRequest(false):openFeedback()}>{request?'Close feedback':reason?'Continue feedback':'Request changes'}</button>
      {canApprove&&!request&&<button data-workshop-action="Approve" className={primary} onClick={()=>{
        if(!reason.trim()||window.confirm('Approve this version and discard your unsent change request?'))act(needsApproval?'approve_copy':'review')
      }}>{approveTitle}</button>}
    </fieldset>:record.editable&&<fieldset disabled={busy||feedback.locked||draft.otherSession||feedback.otherSession||!editable||!form.copy?.trim()} className="be-row be-footer">
      <button className={button} data-workshop-action="Save" onClick={()=>act('save')}>Save draft</button>
      {review&&!dirty?<button type="button" className={primary} onClick={()=>open('Preview')}>Review saved version</button>:
        <button className={primary} data-workshop-action="Submit" onClick={()=>act('submit')}>{form.needs_design?'Submit copy for approval':'Send for review'}</button>}
    </fieldset>}
  </section>
}

export function SourceRoleBrief({project,kind,id,onSaved}){
  const [opened,set]=useState(false)
  return <details className={box} onToggle={e=>set(e.currentTarget.open)}><summary>Team copy and design brief</summary>
    {opened&&<Brief {...{project,kind,id,onSaved}}/>}</details>
}

export function AddActivity({project,onSaved}) {
  const [eng]=useLoad(()=>work(project,'engagements'),[project])
  const [input,set]=useState({title:'',date:'',channel:'social',engagement:''})
  const [busy,spin]=useState(false),[error,fail]=useState('')
  const pending=useRef(null),locked=useRef(false)
  function update(k,v){pending.current=null;set(f=>({...f,[k]:v}))}
  async function submit(e){e.preventDefault();if(locked.current)return;locked.current=true;spin(true);fail('')
    try{
      pending.current??=crypto.randomUUID()
      const id=await work(project,'calendar',{p_request:pending.current,p_input:{...input,engagement:input.engagement||eng.data[0].id}})
      set({title:'',date:'',channel:'social',engagement:''});pending.current=null;onSaved(id)
    }catch(err){fail(err.message)}finally{locked.current=false;spin(false)}
  }
  return <details className={box}><summary>Add calendar entry</summary><Feedback result={eng}/>
    {eng?.data?.length===0&&<p>For an internal project, a manager can add a dated activity from Projects under Plan work. Client calendars require an engagement.</p>}
    {!!eng?.data?.length&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Title<input required className={field} value={input.title} onChange={e=>update('title',e.target.value)}/></label>
      <label>Date<input required className={field} type="date" value={input.date} onChange={e=>update('date',e.target.value)}/></label>
      <label>Channel<select className={field} value={input.channel} onChange={e=>update('channel',e.target.value)}>{['social','content','email'].map(v=><option value={v} key={v}>{label(v)}</option>)}</select></label>
      {eng.data.length>1&&<label>Engagement<select className={field} value={input.engagement||eng.data[0].id} onChange={e=>update('engagement',e.target.value)}>{eng.data.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
      <button className={button}>Save calendar entry</button></fieldset>{error&&<p role="alert">{error}</p>}</form>}</details>
}

export function Board({project,marketing=false}) {
  const [res,reload]=useLoad(()=>work(project,'list'),[project])
  const [choice,select]=useState('')
  const rows=(res?.data||[]).filter(r=>!marketing||['project_task','engagement_work_item'].includes(r.kind))
  const row=rows.find(r=>r.kind+'/'+r.id===choice)
  return <section>{marketing&&<AddActivity project={project} onSaved={id=>{select('project_task/'+id);reload()}}/>}
    <Feedback result={res}/>{res?.data&&<><label className="block my-3">Work card<select className={field} value={row?choice:''} onChange={e=>select(e.target.value)}>
      <option value="">Choose a card</option>{rows.map(r=><option key={r.kind+'/'+r.id} value={r.kind+'/'+r.id}>{names[r.kind]} · {r.title} · {r.status}</option>)}</select></label>
      {!rows.length&&<p>No cards available here yet.</p>}{row&&<Brief key={choice} project={project} kind={row.kind} id={row.id} onSaved={reload}/>}</>}</section>
}

export function ProjectWorkMembers({project}) {
  const [open,setOpen]=useState(false)
  return <details className={box} onToggle={e=>setOpen(e.currentTarget.open)}><summary>Project team and work roles</summary>
    {open&&<Roster key={project} project={project}/>}</details>
}
function Roster({project}) {
  const [res,reload]=useLoad(()=>rpc('project_work_members',{p_project:project}),[project])
  const [email,setEmail]=useState(''),[selected,pick]=useState([]),[msg,setMsg]=useState(''),[busy,spin]=useState(false)
  async function submit(e){e.preventDefault();if(!window.confirm('Apply these project roles to '+email+'? This account will use the restricted contributor workspace.'))return
    spin(true);setMsg('')
    try{await rpc('project_work_members',{p_project:project,p_email:email,p_lanes:selected});setMsg('Project roles saved.');setEmail('');pick([]);reload()}catch(err){setMsg(err.message)}finally{spin(false)}
  }
  return <><Feedback result={res}/>{res?.data&&<><p>Choose the roles a contributor can use in this project. Select a teammate to update their access.</p>
    <ul>{res.data.map(r=><li key={r.email}><button className={button} onClick={()=>{setEmail(r.email);pick(r.lanes);setMsg('')}}>{r.email} · {r.lanes.map(label).join(' + ')}</button></li>)}</ul>
    <form onSubmit={submit}><fieldset disabled={busy}><label>Existing contributor’s work email<input type="email" required className={field} value={email} onChange={e=>{setEmail(e.target.value);pick(res.data.find(r=>r.email.toLowerCase()===e.target.value.trim().toLowerCase())?.lanes||[])}}/></label>
    <div className="flex gap-4 my-2">{lanes.map(v=><label key={v}><input type="checkbox" checked={selected.includes(v)} onChange={e=>pick(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/> {label(v)}</label>)}</div>
    <button className={button} disabled={!selected.length&&!res.data.some(r=>r.email.toLowerCase()===email.trim().toLowerCase())}>{selected.length?'Save project roles':'Remove project access'}</button></fieldset></form>
    <details className={box}><summary>Review team work</summary><Board project={project}/></details></>}
    {msg&&<p role="status">{msg}</p>}</>
}

export default function ProjectRoleWork() {
  const {signOut,user}=useAuth()
  const [res,reload]=useLoad(()=>rpc('my_project_work_roles',{}),[user.id])
  const [id,select]=useState(''),[tab,open]=useState('')
  const row=res?.data?.find(r=>r.project_id===id)||res?.data?.[0]
  const lane=row?.lanes.includes(tab)?tab:row?.lanes[0]
  return <main className="workspace-page"><div className="workspace-container"><header className="flex justify-between items-center">
    <h1 className="workspace-title">My project work</h1><div><button className={button} onClick={reload}>Refresh</button> <button className={button} onClick={signOut}>Sign out</button></div></header>
    <Feedback result={res}/>{res?.data&&!row&&<p>No project roles assigned yet.</p>}
    {row&&<><label>Project<select className={field} value={row.project_id} onChange={e=>{select(e.target.value);open('')}}>{res.data.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}</select></label>
    <nav className="flex gap-2" aria-label="Work roles">{row.lanes.map(v=><button className={button} key={v} aria-pressed={lane===v} onClick={()=>open(v)}>{label(v)}</button>)}</nav>
    {lane==='design'?<ProjectDesignQueues fixedProject={row.project_id}/>:<Board key={row.project_id+lane} project={row.project_id} marketing={lane==='marketing'}/>}</>}
    </div></main>
}


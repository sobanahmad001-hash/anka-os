import Artwork from './Artwork.jsx'
import PrivateDraft from './PrivateDraft.jsx'
import {useEffect, useRef, useState} from 'react'
import WorkshopFilePicker from './WorkshopFilePicker'
import CreativePreview from './CreativePreview.jsx'
import {figmaSource} from '../data/creativePreview.js'
import {useWorkingDraft} from '../hooks/useWorkingDraft.js'
import {supabase} from '../lib/supabase'
import {duplicateUpload, uploadIdentity} from '../data/workCardAssetUpload.js'

const button = 'workspace-button'
const field = 'block w-full mt-1 rounded border p-2 bg-transparent'
const maxBytes = 50 * 1024 * 1024

export default function AssignedDesignCard({projectId, item, userId, onSaved, matched, onBrief, onEvidence, proposal}) {
  const [state, setState] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  function saved(action) {
    setMessage(action==='submit'?'Submitted to your reviewer.':'Design draft saved on this card.')
    setState(null)
    setReload(n=>n+1)
    onSaved?.()
  }
  useEffect(() => {
    const abort = new AbortController()
    setState(null)
    setError('')
    async function read() {
      const {data, error:issue} = await supabase.rpc('design_card_workspace', {
        p_project:projectId, p_kind:item.kind, p_card:item.id,
      }).abortSignal(abort.signal)
      if (abort.signal.aborted) return
      if (issue) { setError(issue.message); return }
      setState(data)
    }
    read().catch(e => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [projectId, item.kind, item.id, reload])

  useEffect(()=>{
    onBrief?.(!state?.brief_blocked&&state?.brief?.approved?state.brief:null)
    return ()=>onBrief?.(null)
  },[state,onBrief])

  return <section className="cp-assigned mt-4 space-y-3" aria-label="Assigned card work">
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error} <button type="button" className={button} onClick={()=>setReload(n=>n+1)}>Reload saved work</button></p>}
    {!state&&!error&&<p role="status">Loading saved work…</p>}
    {state&&<DesignEditor resetMessage={()=>setMessage('')} key={[projectId,item.kind,item.id,userId,state.version?.id].join('/')}
      {...{projectId,item,userId,state,saved,matched,onEvidence,proposal}} reload={()=>setReload(n=>n+1)}/>}
  </section>
}

function DesignEditor({matched,onEvidence,proposal,state,projectId,item,userId,saved,reload,resetMessage}){
  const {version}=state
  const isPage=state.source_kind==='page'
  const initial={note:version?.note||'',figma:version?.figma||'',desktop:state.desktop||'',mobile:state.mobile||'',attachment:''}
  const draft=useWorkingDraft([projectId,item.kind,item.id,'design'].join('/'),initial,[version?.id,state.brief?.version].join('/'))
  const {note,figma,desktop,mobile,attachment}=draft.value
  const update=fields=>{
    resetMessage()
    draft.setValue(previous=>({...previous,...fields}))
  }
  const [file, setFile] = useState(null)
  const [reviewer, setReviewer] = useState(state.reviewers?.length===1?state.reviewers[0].id:'')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileKey, setFileKey] = useState(0)
  const [original,compare]=useState(false)
  const flight = useRef(false)
  const attempt = useRef(null)
  const alive = useRef(false)
  const scope = {p_project:projectId, p_kind:item.kind, p_card:item.id}
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  function choose(chosen) {
    setFile(chosen)
    setFileKey(n=>n+1)
    compare(false)
    update({attachment:chosen?.name||''})
  }
  const dirty=Boolean(file||attachment||note!==initial.note||figma!==initial.figma||desktop!==initial.desktop||mobile!==initial.mobile)
  const brief = state?.brief
  const blocked = state?.brief_blocked || (brief?.kind === 'page' && !brief.approved)
  const changedCopy = Boolean(version && brief && !brief.matches)
  const underReview = version?.status === 'ready_for_internal_review'
  const closed = ['done','cancelled'].includes(item.status)
  const canSubmit = !changedCopy && version?.status === 'in_production' && version.created_by === userId && (version.filename || version.figma)

  const [dismissed,dismiss]=useState(null)
  const linked=isPage?Boolean(desktop&&mobile&&desktop!==mobile):Boolean(figma||file||version?.filename)
  const missingReviewer=Boolean(canSubmit&&!state.reviewers?.length)
  useEffect(()=>{
    onEvidence?.({project:projectId,id:item.id,kind:item.kind,copy:item.copy_number,design:item.design_number,
      blocked,stale:changedCopy,dirty,linked,missingReviewer,canSubmit:!!canSubmit})
    return ()=>onEvidence?.(null)
  },[onEvidence,projectId,item.kind,item.id,item.copy_number,item.design_number,blocked,changedCopy,dirty,linked,missingReviewer,canSubmit])

  async function run(action) {
    if (flight.current || draft.locked || draft.conflict || draft.otherSession || (attachment && !file)) return
    setError('');resetMessage()
    flight.current = true; setBusy(true)
    try {
      let digest = null
      if (action === 'save' && file) {
        if (file.size > maxBytes || !file.size) throw new Error('Choose a non-empty file up to 50 MB.')
        digest = await uploadIdentity(file)
        const path = [projectId,userId,'design',item.kind,item.id,digest].join('/')
        const upload = await supabase.storage.from('work-card-files').upload(path,file,{upsert:false})
        if (upload.error && !duplicateUpload(upload.error)) throw upload.error
      }
      const input = action === 'save'
        ? {p_note:note,p_figma:figma,p_digest:digest,p_filename:file?.name || null,p_keep_file:Boolean(!file && version?.filename)}
        : {p_reviewer:reviewer}
      const args = {...scope,p_action:action,p_previous:version?.id || null,...input}
      if(brief) args.p_copy=brief.version
      if(isPage && action==='save'){args.p_desktop=desktop;args.p_mobile=mobile}
      const key = JSON.stringify(args)
      if (attempt.current?.key !== key) attempt.current = {key,id:crypto.randomUUID()}
      const {error:issue} = await supabase.rpc('design_card_workspace',{...args,p_request:attempt.current.id})
      if (issue) throw issue
      if (alive.current) {
        attempt.current = null
        draft.clear()
        saved(action)
      }
    } catch (e) { if (alive.current) setError(e.message || 'Could not save this change.') }
    finally { flight.current = false; if (alive.current) setBusy(false) }
  }
  const editing=!underReview&&!closed&&!blocked
  const design={...version,desktop:initial.desktop,mobile:initial.mobile}
  const local=editing&&dirty&&!original
  const history={projectId,kind:item.source_kind||item.kind,sourceId:item.source_id||item.id}
  return <>
    {error&&<p role="alert">{error} <button type="button" className={button} disabled={busy}
      onClick={reload}>Reload saved work</button></p>}
    {draft.remote&&<PrivateDraft draft={draft}/>}
    {editing&&dirty&&version&&<div className="cp-toggle" role="group" aria-label="Compare design">
      <button type="button" aria-pressed={!original} onClick={()=>compare(false)}>Your draft</button>
      <button type="button" aria-pressed={original} onClick={()=>compare(true)}>Saved v{version.number}</button>
    </div>}
    {local&&attachment&&!file?<p role="alert">Select {attachment} again to preview it, or remove the pending file below.</p>:
      <CreativePreview {...history} draft={local} file={local?file:undefined} design={local?
        {...design,desktop,mobile,figma:isPage?'':figma}:design}/>}
    {proposal&&proposal!==dismissed&&editing&&<section className="gw-next">
      <strong>Review Figma links · {item.title}</strong>
      {Object.entries(proposal).map(([name,url])=><p key={name}>{name} · <a target="_blank" rel="noopener noreferrer" className="underline" href={url}>{url}</a></p>)}
      <p>Applying replaces the link fields in your local draft. Review and save the design before submitting.</p>
      <button type="button" className={button} disabled={busy||draft.locked||draft.conflict||draft.otherSession}
        onClick={()=>{update(proposal);dismiss(proposal)}}>Apply to draft</button>
      <button type="button" className={button} onClick={()=>dismiss(proposal)}>Dismiss</button>
    </section>}
    {brief?.reason && <p role="status" className="tw-note workspace-action-warning whitespace-pre-wrap"><strong>Changes requested</strong> {brief.reason}</p>}
    {changedCopy && <p role="status">This design uses earlier copy. Review the updated brief and save a new design version.</p>}
    {brief&&<details className="cp-brief" open={!version||changedCopy}>
      <summary>Copy v{brief.number} · {brief.approved?'Approved':'Submitted'} · Design brief</summary>
      {brief.detail?.instructions&&<p className="whitespace-pre-wrap"><strong>Instructions</strong> {brief.detail.instructions}</p>}
      <p className="whitespace-pre-wrap">{brief.copy}</p>
      {brief.detail?.cta&&<p><strong>Call to action</strong> {brief.detail.cta}</p>}
    </details>}
    {blocked && <p role="status">Waiting for a submitted brief and any required copy approval.</p>}
    {!editing ? <>
      <p className="whitespace-pre-wrap">{version?.note}</p>
      {dirty&&<details className="cp-brief">
        <summary>Recover your local draft</summary>
        <p>Editing is paused. Your draft is available here for reference.</p>
        {[note,desktop,mobile,figma,attachment].map((value,index)=>value&&<p key={index}>{value}</p>)}
      </details>}
    </> : <>
      {draft.conflict&&<div className="tw-note workspace-action-warning space-y-2">
        <p role="alert">Saved work changed. Check your draft against the new version before continuing.</p>
        <button className={button} type="button" onClick={()=>{draft.keep();compare(false)}}>Keep my draft</button>
        <button className={button} type="button" onClick={()=>{setFile(null);setFileKey(n=>n+1);draft.discard();compare(false)}}>Load saved version</button>
      </div>}
      {dirty&&(!draft.remote||attachment)&&<p role="status">{draft.stored?'Draft saved in this tab':'Unsaved changes'}{attachment&&' · Files must be reselected if you leave.'}</p>}
      {dirty&&version&&<details className="cp-brief" open={draft.conflict}>
        <summary>Compare with saved v{version.number}</summary>
        {['note','desktop','mobile','figma'].filter(k=>initial[k]!==draft.value[k]).map(k=>
          <div key={k} className="cp-pair">
            <p><strong>Saved {k}</strong>{initial[k]||'None'}</p><p><strong>Draft {k}</strong>{draft.value[k]||'Removed'}</p>
          </div>)}
        {attachment&&<div className="cp-pair"><p><strong>Saved file</strong>{version.filename||'None'}</p><p><strong>Selected file</strong>{attachment}</p></div>}
      </details>}
      <fieldset disabled={busy||draft.locked} className="space-y-3">
        <label className="block">Work notes<textarea className={field} rows={3} maxLength={4000} value={note} placeholder="What changed in this version?" onChange={e=>update({note:e.target.value})}/></label>
        {isPage?<>{matched&&<button type="button" className={button} onClick={()=>update(matched)}>Use matched desktop and mobile frames</button>}{state.reference&&<div className="cp-bar">
          {['desktop','mobile'].map(key=>{
            const frame=figmaSource(state.reference[key])
            return frame&&<a className="underline" key={key} href={frame.original} target="_blank" rel="noreferrer">Saved {key} frame</a>
          })}
          <button type="button" className={button} onClick={()=>update({desktop:state.reference.desktop||'',mobile:state.reference.mobile||''})}>Use these frames</button></div>}
          <div className="cp-pair">
            <label>Desktop Figma frame<input className={field} type="url" maxLength={2000} value={desktop} onChange={e=>update({desktop:e.target.value})}/></label>
            <label>Mobile Figma frame<input className={field} type="url" maxLength={2000} value={mobile} onChange={e=>update({mobile:e.target.value})}/></label>
          </div>
        </>:<label className="block">Figma link<input className={field} type="url" maxLength={2000} value={figma} onChange={e=>update({figma:e.target.value})}/></label>}
        {!isPage&&<Artwork key={projectId} project={projectId} headline={brief?.copy||''} onSelect={choose}/>}
        <div className="cp-bar">
          <label>{version?.filename ? 'Replace design file' : 'Upload design'} · Up to 50 MB<input key={fileKey} className="block my-1 max-w-full" type="file" onChange={e=>choose(e.target.files?.[0]||null)}/></label>
          <WorkshopFilePicker projectId={projectId} onSelect={choose} reuse={!isPage}/>
        </div>
        {attachment&&<p role="status">{file?'Selected':'Reselect'} · {attachment} <button className={button} type="button" onClick={()=>choose(null)}>Remove pending file</button></p>}
        <button className={button+(dirty?' cp-primary':'')} type="button" disabled={draft.locked||draft.otherSession||draft.conflict||Boolean(attachment&&!file)||(!dirty&&!changedCopy&&(!version||version.created_by===userId))} data-workshop-action="Save" onClick={()=>run('save')}>Save draft</button>
      </fieldset>
      {canSubmit&&<fieldset disabled={busy||dirty||draft.locked||draft.otherSession||draft.conflict} className="cp-bar">
        <label>Reviewer<select className={field} value={reviewer} onChange={e=>setReviewer(e.target.value)}>
          <option value="">Choose a reviewer</option>{(state.reviewers||[]).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>
        {!state.reviewers?.length&&<p>A project administrator needs to set up an eligible reviewer.</p>}
        <button className={button+' cp-primary'} type="button" disabled={!reviewer} data-workshop-action="Submit" onClick={()=>run('submit')}>Submit for review</button>
      </fieldset>}
    </>}
  </>
}

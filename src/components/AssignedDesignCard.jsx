import {useEffect, useRef, useState} from 'react'
import WorkshopFilePicker from './WorkshopFilePicker'
import {FrameLinks} from './DesignSourceAssignment.jsx'
import {supabase} from '../lib/supabase'
import {duplicateUpload, uploadIdentity} from '../data/workCardAssetUpload.js'

const button = 'workspace-button'
const field = 'block w-full mt-1 rounded border p-2 bg-transparent'
const maxBytes = 50 * 1024 * 1024

export default function AssignedDesignCard({projectId, item, userId, onSaved}) {
  const [state, setState] = useState(null)
  const [note, setNote] = useState('')
  const [figma, setFigma] = useState('')
  const [desktop,setDesktop]=useState('')
  const [mobile,setMobile]=useState('')
  const [file, setFile] = useState(null)
  const [reviewer, setReviewer] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [fileKey, setFileKey] = useState(0)
  const [download, setDownload] = useState('')
  const flight = useRef(false)
  const attempt = useRef(null)
  const alive = useRef(false)
  const scope = {p_project:projectId, p_kind:item.kind, p_card:item.id}

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    setState(null)
    setDownload('')
    async function read() {
      const {data, error:issue} = await supabase.rpc('design_card_workspace', {
        p_project:projectId, p_kind:item.kind, p_card:item.id,
      }).abortSignal(abort.signal)
      if (abort.signal.aborted) return
      if (issue) { setError(issue.message); return }
      setState(data)
      setNote(data.version?.note || '')
      setFigma(data.version?.figma || '')
      setDesktop(data.desktop || '')
      setMobile(data.mobile || '')
      setReviewer(data.reviewers?.length === 1 ? data.reviewers[0].id : '')
      setFile(null)
      setFileKey(n => n + 1)
    }
    read().catch(e => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [projectId, item.kind, item.id, reload])

  const version = state?.version
  const isPage=state?.source_kind==='page'
  const dirty = Boolean(file || note !== (version?.note || '') || figma !== (version?.figma || '') || desktop !== (state?.desktop||'') || mobile !== (state?.mobile||''))
  const brief = state?.brief
  const blocked = state?.brief_blocked || (brief?.kind === 'page' && !brief.approved)
  const changedCopy = Boolean(version && brief && !brief.matches)
  const underReview = version?.status === 'ready_for_internal_review'
  const closed = ['done','cancelled'].includes(item.status)
  const canSubmit = !changedCopy && version?.status === 'in_production' && version.created_by === userId && (version.filename || version.figma)

  async function run(action) {
    if (flight.current) return
    setError(''); setMessage('')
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
        setMessage(action === 'submit' ? 'Submitted to your reviewer.' : 'Design draft saved on this card.')
        setState(null); setReload(n => n + 1); onSaved?.()
      }
    } catch (e) { if (alive.current) setError(e.message || 'Could not save this change.') }
    finally { flight.current = false; if (alive.current) setBusy(false) }
  }
  return <section className="mt-4 space-y-3" aria-label="Assigned card work">
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error} <button type="button" className={button} disabled={busy}
      onClick={() => {setError(''); setReload(n=>n+1)}}>Reload saved work</button></p>}
    {!state && !error && <p role="status">Loading saved work…</p>}
    {state && <>
      {brief && <section className="workspace-card p-3 space-y-2">
        <h3>Copy v{brief.number} · {brief.approved?'Approved':'Submitted'}</h3>
        <p className="whitespace-pre-wrap">{brief.copy}</p>
        {brief.detail.cta && <p>Call to action · {brief.detail.cta}</p>}
        <p className="whitespace-pre-wrap"><strong>Instructions</strong> {brief.detail.instructions}</p>
        {brief.reason && <p role="status" className="whitespace-pre-wrap"><strong>Changes requested</strong> {brief.reason}</p>}
        {changedCopy && <p>The last design uses different copy. Review the new brief and save a new design version.</p>}
      </section>}
      {blocked && <p role="status">Waiting for a submitted brief and any required copy approval.</p>}
      {version && <p><strong>Version {version.number}</strong> · {version.status.replaceAll('_',' ')}
        {version.filename && <> · {version.filename}</>}
        {version.file_path && <> · {download ? <a href={download} target="_blank" rel="noreferrer">Download file</a> :
          <button type="button" className={button} onClick={async () => {
            try {
              const {data,error:issue} = await supabase.storage.from('work-card-files').createSignedUrl(version.file_path,60,{download:version.filename})
              if (issue) throw issue
              if (alive.current) setDownload(data.signedUrl)
            } catch (e) { if (alive.current) setError(e.message) }
          }}>Get design file</button>}</>}
        {isPage?<FrameLinks desktop={state.desktop} mobile={state.mobile}/>:version.figma && <> · <a href={version.figma} target="_blank" rel="noreferrer">Open Figma design</a></>}
      </p>}
      {underReview || closed || blocked ? <p className="whitespace-pre-wrap">{version?.note}</p> : <>
        <fieldset disabled={busy} className="space-y-3">
          <label className="block">Work notes<textarea className={field} rows={3} maxLength={4000} value={note} onChange={e=>setNote(e.target.value)}/></label>
          {isPage?<>{state.reference&&<div><p>Frames from the saved Figma build</p><FrameLinks {...state.reference}/>
            <button type="button" className={button} onClick={()=>{setDesktop(state.reference.desktop);setMobile(state.reference.mobile)}}>Use these frames</button></div>}
            <label className="block">Desktop Figma frame<input className={field} type="url" maxLength={2000} value={desktop} onChange={e=>setDesktop(e.target.value)}/></label>
            <label className="block">Mobile Figma frame<input className={field} type="url" maxLength={2000} value={mobile} onChange={e=>setMobile(e.target.value)}/></label>
          </>:<label className="block">Figma link<input className={field} type="url" maxLength={2000} value={figma} onChange={e=>setFigma(e.target.value)}/></label>}
          <label className="block">{version?.filename ? 'Replace design file' : 'Upload design'}<input key={fileKey} className="block my-1 max-w-full" type="file" onChange={e=>setFile(e.target.files?.[0] || null)}/></label>
          <WorkshopFilePicker projectId={projectId} onSelect={chosen=>{setFile(chosen);setFileKey(n=>n+1)}}/>
          {file && <p role="status">Selected · {file.name}</p>}
          <button className={button} type="button" disabled={!dirty && !changedCopy && (!version || version.created_by === userId)} onClick={()=>run('save')}>Save draft</button>
        </fieldset>
        {canSubmit && <fieldset disabled={busy || dirty} className="space-y-2">
          <label className="block">Reviewer<select className={field} value={reviewer} onChange={e=>setReviewer(e.target.value)}>
            <option value="">Choose a reviewer</option>{state.reviewers.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
          {!state.reviewers.length && <p>A project administrator needs to set up an eligible reviewer.</p>}
          <button className={button} type="button" disabled={!reviewer} onClick={()=>run('submit')}>Submit for review</button>
        </fieldset>}
      </>}
    </>}
  </section>
}

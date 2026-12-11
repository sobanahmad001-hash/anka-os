import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {ACTIVE_CALL_STATES,CALL_OUTCOMES,EMBEDDED_CALLHIPPO_AVAILABLE,callPhone,callQueue,callWorkspaceKey,canResetOutcomeRequest,freshCallDraft,nextCallContact,prepareCallOutcome,restoreCallWorkspace} from '../data/salesCalling.js'
import './salesCallWorkspace.css'

function loadDrafts(key) {
  try { return restoreCallWorkspace(sessionStorage.getItem(key)) } catch { return null }
}
function hasUnsavedDrafts(session) {
  return Object.values(session?.drafts || {}).some(draft => draft.pending || draft.invalidPending || (!draft.saved && (draft.notes || draft.outcome || draft.due)))
}
export default function SalesCallWorkspace({org,actorId,request,onContactChange,onSaved}) {
  const storageKey = callWorkspaceKey(org, actorId)
  const [session,setSession] = useState(() => loadDrafts(storageKey))
  const sessionRef = useRef(session), panel = useRef(null), saving = useRef(false), live = useRef(true)
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('')
  const [readiness,setReadiness] = useState(null), [setupError,setSetupError] = useState(false), [refresh,refreshSetup] = useState(0)
  const [calls,setCalls] = useState([]), [loadedFor,setLoadedFor] = useState(null), [callError,setCallError] = useState(false)
  const current = session?.queue.find(row => row.id === session.currentId)
  const currentId = current?.id
  const draft = session?.drafts[currentId] || freshCallDraft()
  const activeAttempt = readiness?.active_attempt
  const activeCall = ACTIVE_CALL_STATES.includes(activeAttempt?.state)
  const callLocked = activeCall || busy
  const position = session?.queue.findIndex(row => row.id === currentId) ?? -1
  const following = session && nextCallContact(session.queue, currentId)
  const needsFollowup = ['Callback requested','Appointment booked'].includes(draft.outcome)
  const hasSession = Boolean(session)
  const pendingSave = Boolean(draft.pending || draft.invalidPending)

  useEffect(() => {
    live.current = true
    return () => {live.current = false}
  }, [])

  function commit(update) {
    const next = typeof update === 'function' ? update(sessionRef.current) : update
    sessionRef.current = next
    setSession(next)
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch {
      setNotice('Drafts are available while this page stays open. This browser could not save them for a refresh.')
    }
  }
  function changeDraft(target, update) {
    commit(previous => ({...previous,drafts:{...previous.drafts,[target]:{...freshCallDraft(),...previous.drafts[target],...update}}}))
  }
  useEffect(() => {
    if (!request?.contact || request.org !== org || request.actorId !== actorId) return
    const previous = sessionRef.current
    const rows = callQueue(request.contacts, request.contact)
    if (!rows.length) return
    if (previous && (saving.current || activeCall || previous.drafts[previous.currentId]?.pending || previous.drafts[previous.currentId]?.invalidPending)) {
      commit({...previous,open:true})
      setNotice('Keep the current calling contact open until its call or pending save is resolved. Your notes are still here.')
      return
    }
    if (previous?.queue.some(row => row.id === request.contact.id)) {
      const updated = callQueue([request.contact],null)[0]
      commit({...previous,queue:previous.queue.map(row=>row.id===updated.id?updated:row),currentId:request.contact.id,open:true})
    } else if (hasUnsavedDrafts(previous)) {
      commit({...previous,open:true})
      setNotice('Finish the unsaved outcomes in this queue before starting another queue. Your drafts are still here.')
    } else {
      commit({version:1,queue:rows,currentId:request.contact.id,label:request.label || 'Selected contact',drafts:{},open:true})
      setNotice('')
    }
    setError('')
    requestAnimationFrame(() => panel.current?.scrollIntoView({behavior:'smooth',block:'start'}))
    // A launch is deliberately tied to its request identity, not contact renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])
  useEffect(() => {
    if (!hasSession) return
    const warn = event => {
      if (!hasUnsavedDrafts(sessionRef.current)) return
      event.preventDefault(); event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasSession])
  useEffect(() => {
    if (!session?.open) return
    let live = true
    setSetupError(false)
    supabase.rpc('sales_callhippo_readiness',{org}).then(({data,error}) => {
      if (!live) return
      setReadiness(error ? null : data)
      setSetupError(Boolean(error))
    }).catch(() => { if (live) {setReadiness(null);setSetupError(true)} })
    return () => {live = false}
  }, [org,session?.open,refresh])
  useEffect(() => {
    if (!currentId || !session?.open) return
    let live = true
    setCalls([]);setLoadedFor(null);setCallError(false)
    supabase.from('sales_activities').select('id,summary,occurred_at,details,sales_tasks!activity_id(id)')
      .eq('record_id',currentId).eq('author_id',actorId).eq('kind','Call').eq('details->>source','CallHippo')
      .order('occurred_at',{ascending:false}).order('id').limit(30)
      .then(({data,error}) => {
        if (!live) return
        setCalls((data || []).filter(call=>!Object.hasOwn(call.details || {},'rep_outcome') && !call.sales_tasks?.length));setLoadedFor(currentId);setCallError(Boolean(error))
      }).catch(() => {if (live) {setLoadedFor(currentId);setCallError(true)}})
    return () => {live = false}
  }, [actorId,currentId,session?.open,refresh])

  async function moveTo(contact) {
    const currentDraft = sessionRef.current?.drafts[sessionRef.current.currentId]
    if (!live.current || !contact || saving.current || activeCall || currentDraft?.pending || currentDraft?.invalidPending) return false
    saving.current = true;setBusy(true)
    setError('')
    try {
      if (onContactChange) await onContactChange(contact)
      if (!live.current) return false
      commit(previous => ({...previous,currentId:contact.id}))
      return true
    } catch {
      if (!live.current) return false
      setError('This contact could not be opened. The current contact and notes have been kept.')
      return false
    } finally {saving.current = false;if (live.current) setBusy(false)}
  }
  async function saveOutcome(event, advance) {
    event.preventDefault()
    if (!live.current || saving.current || activeCall || !current) return
    const target = current.id
    const captured = sessionRef.current.drafts[target] || freshCallDraft()
    if (captured.saved) return
    let payload
    try { payload = prepareCallOutcome(target,captured,() => crypto.randomUUID()) }
    catch (failure) {setError(failure.message);return}
    saving.current = true;setBusy(true);setError('');setNotice('')
    // Store the original request before sending it. A response can be lost even
    // when the database committed, so the UI never invents a new ID for a retry.
    changeDraft(target,{pending:payload})
    let saved = false
    try {
      const result = await supabase.rpc('sales_save_call_outcome',payload)
      // A keyed workspace may have unmounted while the request was in flight.
      // Keep its stored pending payload for a safe retry; never advance a new actor.
      if (!live.current) return
      if (result.error) {
        if (canResetOutcomeRequest(result.error,Boolean(captured.pending))) changeDraft(target,{pending:null})
        throw result.error
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.data?.activity_id || '')) throw Error('Save confirmation was incomplete.')
      saved = true
      changeDraft(target,{pending:null,saved:true})
      setNotice(payload.call_activity_id ? 'Outcome saved on the selected call.' : 'Outcome saved as a note. No additional call was counted.')
      refreshSetup(value => value + 1)
      onSaved?.()
    } catch (failure) {
      if (!live.current) return
      setError(sessionRef.current.drafts[target]?.pending
        ? 'The save could not be confirmed. Your exact draft is kept; retry to confirm it before editing or moving on.'
        : failure.message || 'The outcome could not be saved. Your draft has been kept.')
    } finally {saving.current = false;if (live.current) setBusy(false)}
    if (saved && advance && sessionRef.current.currentId === target) {
      const next = nextCallContact(sessionRef.current.queue,target,target)
      if (next) await moveTo(next)
      else setNotice('Outcome saved. You have reached the end of this queue.')
    }
  }
  if (!session || !current) return null
  if (!session.open) return <div className="sales-call-resume"><button type="button" onClick={() => commit({...sessionRef.current,open:true})}>Resume calling workspace · {current.name}</button>{hasUnsavedDrafts(session)&&<span>Drafts kept</span>}</div>

  const noPhone = !callPhone(current.details.phone)
  // No REST-only fallback: actual in-browser media must exist before Dial can be enabled.
  const dialEnabled = EMBEDDED_CALLHIPPO_AVAILABLE && readiness?.calling_enabled && !callLocked && !noPhone
  return <section className="sales-call-workspace" ref={panel} aria-label="Calling workspace">
    <header><div><h2>Calling workspace</h2><p>{session.label} · {position + 1} of {session.queue.length}</p></div><button type="button" disabled={busy} onClick={() => commit({...sessionRef.current,open:false})}>Minimize</button></header>
    <div className="sales-call-connection" aria-label="Calling connection">
      <strong>Calling setup pending</strong>
      <p>{setupError ? 'Calling setup could not be checked. Refresh to try again.' : readiness && !readiness.agent_mapped ? 'Your CallHippo user still needs to be linked by a manager.' : 'Browser calling is being connected. You can prepare notes and work through contacts here.'}</p>
      <button type="button" onClick={() => refreshSetup(value => value + 1)}>Refresh connection</button>
    </div>
    {activeCall&&<p role="status">{activeAttempt.state === 'uncertain' ? 'The last call is waiting for confirmation. Keep this contact open until it is resolved.' : 'A call is still active or waiting for its final result.'}</p>}
    <div className="sales-call-contact">
      <label>Contact in this queue<select value={currentId} disabled={callLocked || pendingSave} onChange={event => moveTo(session.queue.find(row => row.id === event.target.value))}>{session.queue.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <h3>{current.name}</h3><p>{[current.details.company_name,current.details.industry].filter(Boolean).join(' · ')}</p>
      <p>{current.details.phone || 'No phone number'}{current.details.email && ' · ' + current.details.email}</p>
      {noPhone&&<p>Add or correct the phone number on the contact before dialing.</p>}
      <button type="button" disabled={!dialEnabled} title="Calling setup pending">Dial</button>
    </div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {draft.invalidPending&&<p role="alert">This draft’s pending save could not be restored. Ask a manager to review the contact’s saved outcome before trying again.</p>}
    <form onSubmit={event => saveOutcome(event,true)}>
      <fieldset disabled={callLocked || pendingSave || draft.saved}>
        <legend>Outcome and follow-up</legend>
        <label>Attach outcome to<select value={draft.activityId} disabled={loadedFor !== currentId || callError} onChange={event => changeDraft(currentId,{activityId:event.target.value,saved:false})}>
          <option value="">A note on this contact</option>
          {draft.activityId&&!calls.some(call=>call.id===draft.activityId)&&<option value={draft.activityId}>Previously selected call</option>}
          {calls.map(call => <option key={call.id} value={call.id}>{new Date(call.occurred_at).toLocaleString()} · {call.summary}</option>)}
        </select></label>
        {callError&&<p>Existing calls could not be loaded. Refresh the connection to try again, or save a contact note.</p>}
        <label>Call outcome<select required value={draft.outcome} onChange={event => changeDraft(currentId,{outcome:event.target.value,saved:false})}><option value="">Choose an outcome</option>{CALL_OUTCOMES.map(outcome => <option key={outcome}>{outcome}</option>)}</select></label>
        <label>Notes<textarea required maxLength={6000} value={draft.notes} onChange={event => changeDraft(currentId,{notes:event.target.value,saved:false})}/></label>
        {needsFollowup&&<label>{draft.outcome === 'Appointment booked' ? 'Appointment date and time' : 'Callback date and time'}<input required type="datetime-local" value={draft.due} onChange={event => changeDraft(currentId,{due:event.target.value,saved:false})}/></label>}
      </fieldset>
      <div className="sales-call-actions">
        {!draft.saved&&<><button type="button" disabled={callLocked || draft.invalidPending} onClick={event => saveOutcome(event,false)}>{draft.pending ? 'Retry save' : 'Save outcome'}</button><button type="submit" disabled={callLocked || draft.invalidPending}>{draft.pending ? 'Retry save & next' : following ? 'Save & Next' : 'Save & finish'}</button></>}
        {draft.saved&&<><span>Outcome saved</span><button type="button" disabled={callLocked} onClick={() => {changeDraft(currentId,freshCallDraft());setNotice('')}}>Add another outcome</button></>}
        <button type="button" disabled={callLocked || pendingSave || !following} onClick={() => moveTo(following)}>{draft.saved ? 'Next contact' : 'Skip contact'}</button>
      </div>
      <small>Skipping keeps this contact’s draft. Saving without a selected CallHippo call creates a note, so it does not count another call.</small>
    </form>
  </section>
}

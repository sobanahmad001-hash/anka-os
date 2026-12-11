export const CALL_OUTCOMES = ['Connected', 'No answer', 'Left voicemail', 'Busy', 'Wrong number', 'Not interested', 'Callback requested', 'Appointment booked']
export const ACTIVE_CALL_STATES = ['reserved', 'dispatching', 'initiated', 'uncertain']

// A REST call request does not establish an embedded browser audio session.
// Replace this boundary only after CallHippo supplies its supported embed contract.
export const EMBEDDED_CALLHIPPO_AVAILABLE = false

export function callPhone(value) {
  const number = String(value || '').trim().replace(/[\s().-]/g, '').replace(/^00/, '+')
  if (/^[2-9]\d{9}$/.test(number)) return '+1' + number
  if (/^1[2-9]\d{9}$/.test(number)) return '+' + number
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : ''
}

export function callQueue(rows, selected) {
  const unique = []
  const seen = new Set()
  for (const row of rows || []) {
    if (!row?.id || row.archived || (row.kind && row.kind !== 'contact') || seen.has(row.id)) continue
    seen.add(row.id)
    unique.push({id: row.id, name: row.name || 'Contact', details: {
      phone: row.details?.phone || '', email: row.details?.email || '',
      company_name: row.details?.company_name || '', industry: row.details?.industry || '',
    }})
  }
  // A contact opened from elsewhere is a single-contact session, never an
  // accidental start in a stale or unrelated list.
  if (selected && !seen.has(selected.id)) return callQueue([selected], null)
  return unique
}

export function nextCallContact(queue, currentId, savedTarget = currentId) {
  if (savedTarget !== currentId) return null
  const position = queue.findIndex(row => row.id === currentId)
  return position >= 0 ? queue[position + 1] || null : null
}

export function freshCallDraft() {
  return {outcome: '', notes: '', due: '', activityId: '', pending: null, invalidPending: false, saved: false}
}

export function canResetOutcomeRequest(error, wasPending) {
  // A failed retry does not establish whether the original request committed.
  // Keep that request ID even if permissions or validation changed meanwhile.
  if (wasPending) return false
  return /^(22|23|42|P0)/.test(error?.code || '') || ['PGRST202','PGRST301','PGRST302'].includes(error?.code)
}

function restoredOutcome(value, target) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!value || value.target !== target || !uuid.test(value.entry_id || '') || !CALL_OUTCOMES.includes(value.outcome)
    || typeof value.notes !== 'string' || !value.notes.trim() || value.notes.length > 6000
    || (value.call_activity_id !== null && !uuid.test(value.call_activity_id || ''))
    || (value.followup_due !== null && (typeof value.followup_due !== 'string' || value.followup_due.length > 40 || !Number.isFinite(new Date(value.followup_due).getTime())))
    || (['Callback requested','Appointment booked'].includes(value.outcome) && !value.followup_due)) return null
  return {entry_id:value.entry_id,target,outcome:value.outcome,notes:value.notes,followup_due:value.followup_due,call_activity_id:value.call_activity_id}
}

export function prepareCallOutcome(target, draft, makeId) {
  if (draft.invalidPending) throw Error('This draft’s pending save could not be restored. Ask a manager to review the saved outcome before trying again.')
  // An uncertain response must be retried with the exact original request.
  if (draft.pending) {
    if (draft.pending.target !== target) throw Error('The pending save belongs to another contact.')
    const pending = restoredOutcome(draft.pending, target)
    if (!pending) throw Error('This saved request is invalid. Ask a manager to review the contact before saving it again.')
    return pending
  }
  if (!CALL_OUTCOMES.includes(draft.outcome)) throw Error('Choose a call outcome.')
  if (!draft.notes.trim()) throw Error('Add a short note before saving.')
  const needsFollowup = ['Callback requested', 'Appointment booked'].includes(draft.outcome)
  let followup = null
  if (needsFollowup) {
    if (!draft.due || !Number.isFinite(new Date(draft.due).getTime())) throw Error('Choose a follow-up date and time.')
    followup = new Date(draft.due).toISOString()
  }
  return {
    entry_id: makeId(), target, outcome: draft.outcome, notes: draft.notes.trim(),
    followup_due: followup, call_activity_id: draft.activityId || null,
  }
}

export function callWorkspaceKey(org, actorId) {
  return `anka.sales.call-workspace.v1:${org}:${actorId}`
}

export function restoreCallWorkspace(value) {
  try {
    const data = JSON.parse(value || 'null')
    if (data?.version !== 1 || !Array.isArray(data.queue) || typeof data.currentId !== 'string') return null
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const queue = callQueue(data.queue.slice(0, 100).filter(row=>uuid.test(row?.id||'')), null).map(row=>({
      ...row,name:String(row.name).slice(0,300),details:{
        phone:String(row.details.phone).slice(0,80),email:String(row.details.email).slice(0,320),
        company_name:String(row.details.company_name).slice(0,300),industry:String(row.details.industry).slice(0,80),
      },
    }))
    if (!queue.some(row => row.id === data.currentId)) return null
    const drafts = {}
    for (const row of queue) {
      const draft = data.drafts?.[row.id]
      if (!draft || typeof draft.notes !== 'string' || draft.notes.length > 6000) continue
      const pending = restoredOutcome(draft.pending,row.id)
      drafts[row.id] = {
        ...freshCallDraft(), outcome: CALL_OUTCOMES.includes(draft.outcome) ? draft.outcome : '',
        notes: draft.notes, due: typeof draft.due === 'string' ? draft.due : '',
        activityId: uuid.test(draft.activityId || '') ? draft.activityId : '',
        pending, invalidPending: Boolean(draft.pending && !pending) || draft.invalidPending === true,
        saved: draft.saved === true,
      }
    }
    return {version: 1, queue, currentId: data.currentId, label: String(data.label || 'Saved queue').slice(0, 240), drafts, open: data.open !== false}
  } catch { return null }
}

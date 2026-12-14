export function activityPayload(target, values, outcome) {
  const due = values.get('due')
  const next = outcome === 'Appointment booked' ? 'Founder appointment' : (values.get('next') || '').trim() || (due ? 'Follow up' : null)
  if (next && !due) throw new Error('Choose a due date and time for the follow-up.')
  const summary = (values.get('summary') || '').trim()
  const body = [outcome, summary].filter(Boolean).join(' · ') || next
  if (!body) throw new Error('Enter a note, choose an outcome, or schedule a follow-up.')
  const kind = summary || outcome ? values.get('kind') : 'Note'
  return {target, entry_kind:kind, body, metadata:outcome ? {outcome} : {}, next_title:next, next_due:due ? new Date(due).toISOString() : null}
}

export function prepareActivity(previous, payload) {
  const signature = JSON.stringify(payload)
  if (previous?.signature === signature) return previous
  return {signature,args:{...payload,entry_id:crypto.randomUUID(),happened:new Date().toISOString()}}
}

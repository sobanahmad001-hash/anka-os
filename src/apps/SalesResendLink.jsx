import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

export function usePendingInvitations(org, revision) {
  const [state, setState] = useState({ rows: [], error: '' })
  useEffect(() => {
    let active = true
    setState({ rows: [], error: '' })
    supabase.rpc('sales_pending_invitations', { org }).then(({ data, error }) => {
      if (active) setState({ rows: error ? [] : data || [], error: error ? 'Could not load pending setup links. Refresh to try again.' : '' })
    })
    return () => { active = false }
  }, [org, revision])
  return state
}

export function SalesResendLink({ invitation, disabled, onSent }) {
  const [waiting, setWaiting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)
  const { last_sent: lastSent, member_id: member, email } = invitation
  useEffect(() => {
    const remaining = Date.parse(lastSent) + 60000 - Date.now()
    setWaiting(remaining > 0)
    if (remaining > 0) {
      const timer = setTimeout(() => setWaiting(false), remaining + 250)
      return () => clearTimeout(timer)
    }
  }, [lastSent])

  async function resend() {
    if (disabled || lock.current || waiting ||
        !window.confirm('Send a new password setup link to ' + email + '? Their Sales role will stay the same.')) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { data, error: problem } = await supabase.functions.invoke('sales-resend-link', {
        body: { member, last_sent: lastSent },
      })
      if (problem || !data?.message) {
        const response = await problem?.context?.json?.().catch(() => null)
        throw Error(response?.message || 'Sending could not be confirmed. Refresh and check the inbox before retrying.')
      }
      setNotice(data.message)
      onSent(data.message)
    } catch (failure) {
      setError(failure.message || 'Could not confirm the new link.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return <div style={{ display: 'grid', gap: 5, justifyItems: 'start', overflowWrap: 'anywhere', minWidth: 0 }}>
    <button type="button" disabled={busy || disabled || waiting} onClick={resend}>
      {busy ? 'Sending…' : 'Resend link'}
    </button>
    <small>Last sent {new Date(lastSent).toLocaleString()}</small>
    {waiting && <small>Available one minute after sending.</small>}
    {notice && <small role="status">{notice}</small>}
    {error && <small role="alert">{error}</small>}
  </div>
}

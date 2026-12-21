import SalesBusinessAccess from './SalesBusinessAccess.jsx'
import { SalesResendLink, usePendingInvitations } from './SalesResendLink.jsx'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import './salesTeam.css'

const statuses = {
  active: 'Active', invited: 'Invited', paused: 'Paused',
  reserved: 'Delivery unconfirmed', organization: 'Organization member',
}
const number = value => Number(value).toLocaleString()

export default function SalesTeam({ org, onChange }) {
  const [rows, setRows] = useState(null)
  const [version, reload] = useState(0)
  const pending = usePendingInvitations(org, version)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')

  useEffect(() => {
    let current = true
    setRows(null)
    supabase.rpc('sales_team_roster', { org }).then(({ data, error }) => {
      if (!current) return
      if (error) setError('Unable to load Sales agents. Refresh to try again.')
      setRows(error ? [] : data || [])
    })
    return () => { current = false }
  }, [org, version])

  async function change(action) {
    if (busy) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      setNotice(await action())
      onChange()
    } catch (e) {
      setError(e.message || 'Unable to confirm the change. Review the agent list.')
    } finally {
      reload(v => v + 1)
      setBusy(false)
    }
  }

  function invite(event) {
    event.preventDefault()
    const address = email.trim().toLowerCase()
    if (!address || !window.confirm('Send a Sales-only agent invitation to ' + address + '?')) return
    change(async () => {
      const { data, error } = await supabase.functions.invoke('sales-invite-agent', { body: { email: address } })
      if (error) {
        const response = await error.context?.json?.().catch(() => null)
        throw Error(response?.message || 'Could not confirm the invitation. Check the list before retrying.')
      }
      setEmail('')
      return data.message + ' ' + address
    })
  }

  function toggle(row) {
    const enabled = row.status === 'paused'
    const verb = enabled ? 'Restore' : 'Pause'
    if (!window.confirm(verb + ' Sales access for ' + row.email + '? Contacts and call history will be kept.')) return
    change(async () => {
      const { error } = await supabase.rpc('sales_set_agent_access', { org, agent: row.agent_id, enabled })
      if (error) throw Error('Access change was not confirmed. Check the agent’s current status.')
      return 'Sales access ' + (enabled ? 'restored' : 'paused') + ' for ' + row.email + '.'
    })
  }

  const visible = rows?.filter(row =>
    (row.agent_name + ' ' + row.email).toLowerCase().includes(filter.trim().toLowerCase()))
  return <div className="sales-team">
    <section className="sales-desk-card">
      <h2>Invite a sales agent</h2>
      <p>Agents can work with their own and assigned contacts in Sales. They have no access to other Anka workspaces.</p>
      <form onSubmit={invite}>
        <label>Work email<input required type="email" maxLength={254} value={email} placeholder="agent@company.com"
          disabled={busy} onChange={e => setEmail(e.target.value)}/></label>
        <button disabled={busy || !email.trim()}>Send invitation</button>
      </form>
    </section>
    <SalesBusinessAccess key={org} org={org} onChange={onChange}/>
    {error && <p role="alert">{error}</p>}
    {pending.error && <p role="alert">{pending.error}</p>}
    {notice && <p role="status">{notice}</p>}
    <section className="sales-desk-card">
      <header><h2>Sales agents {rows && '· ' + rows.length}</h2>
        <button disabled={busy} onClick={() => { setError(''); reload(v => v + 1) }}>Refresh</button>
      </header>
      <p>Added counts active contacts created by the agent. Assigned counts contacts they currently own. Calls includes all calls logged by the agent, including unanswered calls.</p>
      {rows?.length > 0 && <input type="search" aria-label="Search agents" placeholder="Find by name or email"
        value={filter} onChange={e => setFilter(e.target.value)}/>}
      {!rows ? <p role="status">Loading agents…</p> : visible.length ?
        <ul>{visible.map(row => <li key={row.agent_id || row.email}>
          <div className="sales-team-person">
            <strong>{row.agent_name}</strong><small>{row.email}</small>
            <span data-state={row.status}>{statuses[row.status]}</span>
          </div>
          <dl>{[['Added', row.added], ['Assigned', row.assigned], ['Calls', row.calls]].map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{number(value)}</dd></div>)}</dl>
          {row.status === 'organization' ? <small>Managed by an organization administrator</small>
            : !row.agent_id ? <small>Check delivery before retrying. Unused reservations expire after 24 hours.</small>
            : <div style={{ display: 'grid', justifyItems: 'start', gap: 8, minWidth: 0 }}>
              {row.status === 'invited' && pending.rows.filter(item => item.member_id === row.agent_id && item.access_level === 'rep').map(item =>
                <SalesResendLink key={item.member_id} invitation={item} disabled={busy}
                  onSent={message => { setError(''); setNotice(message); reload(v => v + 1) }}/>
              )}
              <button disabled={busy} onClick={() => toggle(row)}>
              {row.status === 'paused' ? 'Restore access' : 'Pause access'}
              </button>
            </div>}
        </li>)}</ul>
        : !error && <p>{filter.trim() ? 'No agents match this search.' : 'No agents yet. Invite your first agent above.'}</p>}
    </section>
  </div>
}

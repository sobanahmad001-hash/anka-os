import WordPressOwnerPairing from './WordPressOwnerPairing.jsx'
import WordPressConnectorDownload from './WordPressConnectorDownload.jsx'
import {useCallback, useEffect, useRef, useState} from 'react'
import {Link} from 'react-router-dom'
import {websiteStaging} from '../data/websiteStagingClient.js'
import WebsiteStagingConnectionLink from './WebsiteStagingConnectionLink.jsx'

function CredentialForm({scope, signal, projectName, locked, onBusy, onSaved}) {
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [targets, setTargets] = useState(null)
  const [targetsFailed, setTargetsFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const active = useRef(false)
  const inFlight = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => {
    let current = true
    setTargetsFailed(false)
    setTargets(null)
    websiteStaging.workspace(scope, {signal}).then(result => {
      if (current && !signal?.aborted) setTargets(result.targets.filter(target => target.current))
    }).catch(() => { if (current && !signal?.aborted) setTargetsFailed(true) })
    return () => { current = false }
  }, [scope.organizationId, scope.projectId, scope.engagementId, scope.actorId, signal, refresh]) // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(event) {
    event.preventDefault()
    if (locked || inFlight.current || signal?.aborted) return
    const form = event.currentTarget
    const fields = form.elements
    const input = {baseUrl:fields.baseUrl.value.trim(), username:fields.username.value.trim(), applicationPassword:fields.applicationPassword.value}
    fields.applicationPassword.value = ''
    inFlight.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await websiteStaging.connect(scope, input, {signal})
      if (active.current && !signal?.aborted) {
        setNotice('Connected ' + saved.base_url + ' to ' + projectName + ' for staging previews.')
        setRefresh(value => value + 1)
        onSaved()
      }
    } catch {
      if (active.current && !signal?.aborted) setError('Could not connect this site. Check your project access, HTTPS address, Application Password and receiver setup, then try again.')
    } finally {
      inFlight.current = false
      if (active.current) { setBusy(false); onBusy(false) }
    }
  }
  const inputClass = 'block min-w-0 w-full rounded-lg border border-[var(--anka-muted)] bg-[var(--anka-surface)] p-2 text-base'
  return <form onSubmit={submit} aria-label={'Connect WordPress to ' + projectName} className="space-y-3">
    {targetsFailed ? <p>Could not load saved staging sites. <button type="button" className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button></p>
      : targets === null ? <p role="status">Checking saved staging sites…</p>
      : targets.length ? <ul aria-label="Saved staging sites">{targets.map(target => <li key={target.id} className="break-all">Staging site · {target.base_url}</li>)}</ul>
      : <p>No current staging target appears in recent bindings.</p>}
    <fieldset disabled={busy || locked} className="min-w-0 space-y-3">
      <label className="block">HTTPS staging site URL<input className={inputClass} type="url" required name="baseUrl" placeholder="https://staging.example.com" /></label>
      <label className="block">WordPress username<input className={inputClass} required name="username" autoComplete="off" maxLength={120} /></label>
      <label className="block">Application Password<input className={inputClass} required type="password" name="applicationPassword" autoComplete="new-password" aria-describedby="wp-password-help" /></label>
      <p id="wp-password-help">In WordPress, open Users → Profile → Application Passwords. Name the password for this project, choose Add New Application Password and paste it above.</p>
      <details><summary>Set up the staging receiver</summary><p>Activate Anka Staging Receiver on the staging site. Set the WordPress environment to staging and configure its unique ANKA_STAGING_SITE_ID. Use an account with the Anka Staging Agent role. The server operator must enable this HTTPS origin.</p></details>
      <button type="submit" className="workspace-button workspace-button-primary">{busy ? 'Checking site…' : 'Verify and connect staging site'}</button>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </form>
}

export default function ProjectWordPressSetup({project, engagementId, organizationId, actorId, membership, signal, initiallyOpen, onLockChange}) {
  const [open, setOpen] = useState(initiallyOpen)
  const [visited, setVisited] = useState(initiallyOpen)
  const [linkLocked, setLinkLocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)
  function changeSaving(value) { setSaving(value); onLockChange?.(value || linkLocked) }
  const linkChanged = useCallback(value => { setLinkLocked(value); onLockChange?.(value) }, [onLockChange])
  function guardNavigation(event) { if (linkLocked || saving) event.preventDefault() }
  const canManage = Boolean(actorId && organizationId === project.organization_id &&
    membership?.status === 'active' && ['system_owner', 'operations_admin'].includes(membership.role) && !project.archived_at)
  const scope = {organizationId, projectId: project.id, engagementId, actorId}

  return <details className="workspace-card p-4" open={open} onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) setVisited(true) }}>
    <summary className="cursor-pointer font-semibold">WordPress setup</summary>
    {visited && <div className="mt-3 space-y-3">
      <p>Connect WordPress for {project.name}.</p>
      <WordPressConnectorDownload/>
      <section className="space-y-2">
        <h3 className="font-semibold">Staging site</h3>
        {canManage ? <>
          {engagementId ? <>
            <WordPressOwnerPairing key={[organizationId, project.id, engagementId, actorId, "staging"].join(":")} scope={scope} projectName={project.name} mode="staging" signal={signal} disabled={saving || linkLocked} onBusy={changeSaving} onSaved={() => setRevision(value => value + 1)}/>
            <details><summary>Manual staging connection</summary><CredentialForm key={engagementId} scope={scope} signal={signal} projectName={project.name} locked={linkLocked || saving} onBusy={changeSaving} onSaved={() => setRevision(value => value + 1)}/></details>
            <WebsiteStagingConnectionLink key={revision} scope={scope} canLink disabled={saving} signal={signal} repository={websiteStaging} onLockChange={linkChanged}/>
          </> : <p>Link an engagement to set up this project’s staging site.</p>}
        </> : <p>An active organization owner or operations administrator can link this project to a staging site.</p>}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Live site</h3>
        {canManage && engagementId ? <WordPressOwnerPairing key={[organizationId, project.id, engagementId, actorId, "production"].join(":")} scope={scope} projectName={project.name} mode="production" signal={signal} disabled={saving || linkLocked} onBusy={changeSaving} onSaved={() => setRevision(value => value + 1)}/> : <p>An active owner or operations administrator and project engagement are required.</p>}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Drafts on a live site</h3>
        <p>Live-site drafts use a dedicated draft-only receiver and an expiring grant for a specific Work card. An administrator verifies the site and grants access to that card.</p>
        <Link onClick={guardNavigation} className="underline" to={`/sphere/workspace/projects/${encodeURIComponent(project.id)}?tab=project-chat&channel=website&pipelineService=website`}>Open Website chat</Link>
      </section>
    </div>}
  </details>
}

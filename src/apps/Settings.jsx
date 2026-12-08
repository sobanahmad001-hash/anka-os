import DesignMediaSpendingSettings from '../components/DesignMediaSpendingSettings.jsx'
import DesignMediaPricingSettings from '../components/DesignMediaPricingSettings.jsx'
import { connectionSaveErrorMessage } from '../data/integrationSave.js'
import { OPENAI_ROUTINE_MODEL, OPENAI_TEXT_MODELS } from '../data/openaiModelPolicy.js'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import {
  CONFIGURABLE_CONNECTOR_IDS,
  CONNECTOR_CATALOG,
  DEPARTMENT_LABELS,
  connectorLabel,
} from '../config/connectorCatalog.js'
import { runCurrentModelAllowlistRequest } from '../data/departmentChatModelSelection.js'
import { integrations } from '../data/integrationRepository.js'
import ContentCustomFieldSettings from '../components/ContentCustomFieldSettings.jsx'
import DepartmentChatModelAllowlist from '../components/DepartmentChatModelAllowlist.jsx'
import PipelineAiTextRouteSettings from '../components/PipelineAiTextRouteSettings.jsx'
import { useOrganization } from '../context/OrganizationContext.jsx'

const INPUT = 'w-full rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] px-3.5 py-2.5 text-sm text-[var(--anka-ink)] focus:border-[var(--anka-violet)] focus:ring-2 focus:ring-[var(--anka-focus)]'
const BUTTON = 'workspace-button disabled:cursor-not-allowed disabled:opacity-50'

function initialForm(provider = 'openai') {
  const connector = CONNECTOR_CATALOG[provider]
  return {
    provider,
    display_name: '',
    base_url: '',
    secret_name: `${connector.secretPrefix || ''}PRIMARY`,
    department_ids: provider === 'higgsfield' ? [] : [...connector.departments],
    organization_only: provider === 'higgsfield',
    owner: '', repo: '', file_key: '', username: '',
    model_id: provider === 'openai' ? OPENAI_ROUTINE_MODEL : '',
    property_id: '', site_url: '', customer_id: '', login_customer_id: '',
    brand_id: '', facebook_page_id: '', instagram_account_id: '',
  }
}

function labelize(value) {
  return String(value || 'unknown').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function Status({ value }) {
  const style = value === 'verified' ? 'bg-[var(--anka-success-soft)] text-[var(--anka-success)]' : value === 'error' ? 'bg-[var(--anka-danger-soft)] text-[var(--anka-danger)]' : ['oauth_planned', 'authorizing'].includes(value) ? 'bg-[var(--anka-warning-soft)] text-[var(--anka-warning)]' : 'bg-[var(--anka-surface-raised)] text-[var(--anka-ink)]'
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${style}`}>{labelize(value)}</span>
}

export default function Settings() {
  const { activeOrganizationId, activeMembership, scopeRevision, requestSignal } = useOrganization()
  const currentModelScope = useRef({ organizationId: activeOrganizationId, revision: scopeRevision })
  currentModelScope.current = { organizationId: activeOrganizationId, revision: scopeRevision }
  const modelLoadGeneration = useRef(0)
  const [searchParams, setSearchParams] = useSearchParams()
  const [connections, setConnections] = useState([])
  const [modelConnections, setModelConnections] = useState([])
  const [modelCanManage, setModelCanManage] = useState(false)
  const [brands, setBrands] = useState([])
  const [canManage, setCanManage] = useState(false)
  const [form, setForm] = useState(() => initialForm(searchParams.get('configure') === 'wordpress' ? 'wordpress' : 'openai'))
  const [readFailed, setReadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const saveInFlight = useRef(false)
  const [saveFeedback, setSaveFeedback] = useState(null)
  const [testingId, setTestingId] = useState('')
  const [reportingDrafts, setReportingDrafts] = useState({})
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function loadConnections() {
    setReadFailed(false)
    setLoading(true)
    setError('')
    const organizationId = activeOrganizationId
    const revision = scopeRevision
    const stillCurrent = () => currentModelScope.current.organizationId === organizationId
      && currentModelScope.current.revision === revision && !requestSignal?.aborted
    if (!organizationId) {
      setConnections([]); setCanManage(false); setLoading(false); return
    }
    try {
      const [result, brandRows] = await Promise.all([
        integrations.listForOrganization(organizationId, null, { signal: requestSignal, includeRetained: true }),
        integrations.listBrands(),
      ])
      if (!stillCurrent()) return
      setConnections(result.connections || [])
      setBrands(brandRows)
      setReportingDrafts(Object.fromEntries((result.connections || []).filter(connection => connection.provider?.startsWith('google_')).map(connection => [connection.id, {
        property_id: connection.public_config?.property_id || '', site_url: connection.public_config?.site_url || '',
        customer_id: connection.public_config?.customer_id || '', login_customer_id: connection.public_config?.login_customer_id || '',
      }])))
      setCanManage(Boolean(result.can_manage))
    } catch (loadError) {
      if (stillCurrent()) { setReadFailed(true); setError(loadError.message) }
    } finally {
      if (stillCurrent()) setLoading(false)
    }
  }

  async function loadModelConnections() {
    const request = { organizationId: activeOrganizationId, revision: scopeRevision, signal: requestSignal }
    const generation = ++modelLoadGeneration.current
    if (!request.organizationId || request.signal?.aborted) {
      setModelConnections([])
      setModelCanManage(false)
      return
    }
    await runCurrentModelAllowlistRequest({
      request, generation,
      currentScope: () => currentModelScope.current,
      currentGeneration: () => modelLoadGeneration.current,
      load: currentRequest => integrations.listModelAllowlist(
        currentRequest.organizationId, { signal: currentRequest.signal },
      ),
      onSuccess: result => {
        if (result.organization_id !== request.organizationId) {
          throw new Error('Model access response does not match the selected organization')
        }
        setModelConnections(result.connections || [])
        setModelCanManage(Boolean(result.can_manage))
      },
      onError: loadError => setError(loadError.message),
    })
  }

  useEffect(() => { setConnections([]); setCanManage(false); setLoading(true); loadConnections() }, [activeOrganizationId, scopeRevision])
  useEffect(() => {
    setModelConnections([])
    setModelCanManage(false)
    loadModelConnections()
    return () => { modelLoadGeneration.current += 1 }
  }, [activeOrganizationId, scopeRevision])
  useEffect(() => {
    const outcome = searchParams.get('oauth')
    if (!outcome) return
    const provider = searchParams.get('provider')
    const reason = searchParams.get('reason')
    if (outcome === 'success') {
      setMessage(`${connectorLabel(provider)} was authorised successfully.`)
      setError('')
      loadConnections()
    } else {
      setMessage('')
      setError(`${provider === 'meta' ? 'Meta' : 'Google'} authorisation was not completed${reason ? ` (${labelize(reason)})` : ''}.`)
    }
    const next = new URLSearchParams(searchParams)
    for (const key of ['oauth', 'provider', 'reason']) next.delete(key)
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  function chooseProvider(provider) {
    setForm(initialForm(provider))
    setSaveFeedback(null)
    setMessage('')
    setError('')
  }

  function toggleDepartment(departmentId) {
    setForm((current) => ({
      ...current,
      department_ids: current.department_ids.includes(departmentId)
        ? current.department_ids.filter((id) => id !== departmentId)
        : [...current.department_ids, departmentId],
    }))
  }

  async function saveConnection(event) {
    event.preventDefault()
    if (saveInFlight.current || !CONFIGURABLE_CONNECTOR_IDS.includes(form.provider)) return
    if (!form.organization_only && !form.department_ids.length) {
      setSaveFeedback({ kind: 'error', text: 'Select at least one department for this connector.' })
      return
    }
    saveInFlight.current = true
    setSaveFeedback({ kind: 'pending', text: 'Saving connector metadata…' })
    setSaving(true)
    setMessage('')
    setError('')
    try {
      const publicConfig = form.provider === 'github'
        ? { owner: form.owner, repo: form.repo }
        : form.provider === 'figma'
          ? { file_key: form.file_key }
          : form.provider === 'wordpress'
            ? { username: form.username }
            : { model_id: form.model_id }
      const saveTextConnection = form.organization_only
        ? connection => integrations.saveOrganizationTextConnection(activeOrganizationId, connection)
        : integrations.save
      await saveTextConnection({
        provider: form.provider,
        display_name: form.display_name,
        base_url: form.base_url,
        secret_name: form.secret_name,
        public_config: publicConfig,
        department_ids: form.department_ids,
      })
      setSaveFeedback({ kind: 'success', text: `Saved ${form.display_name.trim()}${form.organization_only ? ' as an organization-only connection' : ''}. Test the saved connection, then save its model access. No model access was granted by this save.` })
      setForm(initialForm(form.provider))
      await loadConnections()
      if (form.organization_only) await loadModelConnections()
    } catch (saveError) {
      setSaveFeedback({ kind: 'error', text: connectionSaveErrorMessage(saveError) })
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  async function testConnection(connection) {
    setTestingId(connection.id)
    setMessage('')
    setError('')
    try {
      const result = await integrations.testForOrganization(activeOrganizationId, connection.id, { signal: requestSignal })
      setMessage(connection.provider === 'higgsfield'
        ? `Higgsfield credential checked in ${result.latency_ms} ms. Seedance model access and pricing still need separate checks.`
        : `${connectorLabel(connection.provider)} verified in ${result.latency_ms} ms.`)
      await loadConnections()
    } catch (testError) {
      // A failed server test also persists its connection status. Refresh before
      // restoring the error because loading connections clears transient errors.
      await loadConnections()
      setError(testError.message)
    } finally {
      setTestingId('')
    }
  }

  async function authorizeGoogle(event, existingConnection = null) {
    event?.preventDefault()
    const source = existingConnection || form
    if (!source.department_ids?.length) return setError('Select at least one department for this connector.')
    setSaving(true)
    setMessage('')
    setError('')
    try {
      const result = await integrations.startGoogleOAuth({
        provider: source.provider,
        connection_id: existingConnection?.id || null,
        display_name: source.display_name,
        department_ids: source.department_ids,
        public_config: {
          property_id: source.public_config?.property_id || source.property_id,
          site_url: source.public_config?.site_url || source.site_url,
          customer_id: source.public_config?.customer_id || source.customer_id,
          login_customer_id: source.public_config?.login_customer_id || source.login_customer_id,
        },
        return_path: '/settings',
      })
      window.location.assign(result.authorize_url)
    } catch (authorizeError) {
      setError(authorizeError.message)
      setSaving(false)
    }
  }

  async function saveGoogleReporting(connection) {
    setSaving(true); setMessage(''); setError('')
    try {
      await integrations.configureGoogleReporting(connection.id, reportingDrafts[connection.id] || {})
      setMessage(`${connection.display_name} reporting scope saved.`)
      await loadConnections()
    } catch (saveError) {
      setSaveFeedback({ kind: 'error', text: connectionSaveErrorMessage(saveError) })
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  async function authorizeMeta(event, existingConnection = null) {
    event?.preventDefault()
    const source = existingConnection || form
    if (!source.department_ids?.length) return setError('Select at least one department for this connector.')
    setSaving(true); setMessage(''); setError('')
    try {
      const result = await integrations.startMetaOAuth({
        connection_id: existingConnection?.id || null,
        display_name: source.display_name,
        department_ids: source.department_ids,
        brand_id: source.public_config?.brand_id || source.brand_id,
        facebook_page_id: source.public_config?.facebook_page_id || source.facebook_page_id,
        instagram_account_id: source.public_config?.instagram_account_id || source.instagram_account_id || null,
        return_path: '/settings',
      })
      window.location.assign(result.authorize_url)
    } catch (authorizeError) {
      setError(authorizeError.message)
      setSaving(false)
    }
  }

  async function syncMeta(connection) {
    setSaving(true); setMessage(''); setError('')
    try {
      const result = await integrations.syncMetaOrganicMetrics(connection.id)
      setMessage(`${connection.display_name} synced ${result.synced} organic snapshot${result.synced === 1 ? '' : 's'} for ${result.snapshot_date}.`)
      await loadConnections()
    } catch (syncError) {
      setError(syncError.message)
    } finally {
      setSaving(false)
    }
  }

  async function disconnectMeta(connection) {
    setSaving(true); setMessage(''); setError('')
    try {
      await integrations.disconnectMetaOAuth(connection.id)
      setMessage(`${connection.display_name} was disconnected and its stored Meta token was deleted.`)
      await loadConnections()
    } catch (disconnectError) {
      setError(disconnectError.message)
    } finally {
      setSaving(false)
    }
  }

  async function disconnectGoogle(connection) {
    setSaving(true)
    setMessage('')
    setError('')
    try {
      const result = await integrations.disconnectGoogleOAuth(connection.id)
      setMessage(`${connection.display_name} was disconnected${result.remote_revoked ? ' and its Google grant was revoked' : ''}.`)
      await loadConnections()
    } catch (disconnectError) {
      setError(disconnectError.message)
    } finally {
      setSaving(false)
    }
  }

  async function disableConnection(connection) {
    setSaving(true)
    setMessage('')
    setError('')
    try {
      await integrations.disableForOrganization(activeOrganizationId, connection.id, { signal: requestSignal })
      setMessage(`${connection.display_name} was disabled. Its Supabase secret was not deleted.`)
      await loadConnections()
    } catch (disableError) {
      setError(disableError.message)
    } finally {
      setSaving(false)
    }
  }

  const configuredConnections = connections.filter(connection => !connection.archived_at && connection.status !== 'disabled')
  const retainedConnections = connections.filter(connection => connection.archived_at || connection.status === 'disabled')
  const selected = CONNECTOR_CATALOG[form.provider]

  return (
    <div className="h-full overflow-y-auto bg-[var(--anka-canvas)] text-[var(--anka-ink)]">
      <header className="border-b border-[var(--anka-line)] px-6 py-5">
        <p className="workspace-eyebrow">Administration</p>
        <h1 className="workspace-title">Connections & administration</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--anka-muted)]">Configure a provider once and assign it to the departments allowed to use it. Named provider secrets and encrypted OAuth tokens remain server-side. External writes remain human-controlled.</p>
      </header>

      <main className="workspace-page workspace-container space-y-6">
        <section aria-label="Connection guidance" className="ux-settings-guidance"><h2 className="text-lg font-semibold">Connection, access and use</h2><ol><li><strong>Connection status</strong><p className="ux-secondary">Configured means saved. Verified records show a completed verification; retain their existing status.</p><a href="#configured-connections">Review saved connections</a></li><li><strong>Project access</strong><p className="ux-secondary">Department and project access are separate. WordPress project linking and exact target review stay in Development.</p></li><li><strong>Use & limits</strong><p className="ux-secondary">Available models, paid execution and source consent keep their own controls. A connection never approves a run or publication.</p><a href="#workspace-model-controls" onClick={()=>{const panel=document.getElementById('workspace-model-controls');if(panel){panel.open=true;panel.querySelector('summary')?.focus()}}}>View model and usage controls</a></li></ol></section>
        {error && <div className="rounded-xl border border-[var(--anka-danger)] bg-[var(--anka-danger-soft)] px-4 py-3 text-sm text-[var(--anka-danger)]">{error}</div>}
        {message && <div className="rounded-xl border border-[var(--anka-success)] bg-[var(--anka-success-soft)] px-4 py-3 text-sm text-[var(--anka-success)]">{message}</div>}

        <details className="workspace-card p-5" id="workspace-model-controls"><summary className="font-semibold">Models, usage & advanced configuration</summary><div className="mt-5 space-y-5">
        <ContentCustomFieldSettings />
        <DepartmentChatModelAllowlist
          key={`${activeOrganizationId}:${scopeRevision}`}
          requestSignal={requestSignal}
          organizationId={activeOrganizationId}
          connections={modelConnections}
          canManage={modelCanManage}
          onSaved={loadModelConnections}
        />
        <DesignMediaPricingSettings key={`media-pricing:${activeOrganizationId}:${scopeRevision}`} organizationId={activeOrganizationId} requestSignal={requestSignal} canManage={['system_owner','operations_admin'].includes(activeMembership?.role)} />
        <DesignMediaSpendingSettings key={`media-spending:${activeOrganizationId}:${scopeRevision}`} organizationId={activeOrganizationId} requestSignal={requestSignal} canManage={["system_owner","operations_admin"].includes(activeMembership?.role)} />
        <PipelineAiTextRouteSettings
          key={`routes:${activeOrganizationId}:${scopeRevision}`}
          organizationId={activeOrganizationId}
          connections={modelConnections}
          canManage={['system_owner', 'operations_admin'].includes(activeMembership?.role)}
          requestSignal={requestSignal}
        />

        </div></details>
        <section aria-label="Connection providers" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Object.entries(CONNECTOR_CATALOG).map(([id, connector]) => {
            const providerConnections = configuredConnections.filter((connection) => connection.provider === id)
            const providerStatus = ['verified', 'error', 'configured', 'authorizing'].find(status =>
              providerConnections.some(connection => connection.status === status)) || 'disconnected'
            return (
              <button key={id} type="button" onClick={() => chooseProvider(id)} className={`rounded-2xl border p-5 text-left transition ${form.provider === id ? 'border-[var(--anka-violet)] bg-[var(--anka-violet-soft)]' : 'border-[var(--anka-line)] bg-[var(--anka-surface)] hover:border-[var(--anka-line)]'}`}>
                <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--anka-muted)]">{connector.category}</p><h2 className="mt-1 font-semibold">{connector.label}</h2></div><Status value={connector.availability === 'available' ? (loading ? 'checking' : readFailed ? 'unavailable' : providerStatus) : connector.availability} /></div>
                <p className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">{connector.description}</p>
              </button>
            )
          })}
        </section>

        {retainedConnections.length > 0 && <details className="rounded-2xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-5">
          <summary className="cursor-pointer font-semibold">Disabled or archived connections ({retainedConnections.length})</summary>
          <p className="mt-3 text-sm text-[var(--anka-muted)]">These records retain their names and history. Their names cannot be reused. They are not active connections and cannot be converted to a different scope.</p>
          <div className="mt-3 space-y-3">{retainedConnections.map(connection => <article key={connection.id} className="rounded-xl border border-[var(--anka-line)] p-3">
            <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{connection.display_name}</h3><Status value={connection.status} /></div>
            <p className="mt-1 text-sm">{connectorLabel(connection.provider)} · {connection.organization_level ? 'Original organization-only scope' : (connection.department_ids || []).length ? `Original department scope: ${connection.department_ids.map(id => DEPARTMENT_LABELS[id] || id).join(', ')}` : 'Original engagement scope'}</p>
            <p className="mt-1 text-xs text-[var(--anka-muted)]">Name reserved. For a new organization-only connection, use a distinct name and select Organization-only before saving. This retained record will remain unchanged.</p>
          </article>)}</div>
        </details>}

        <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
          <section className="workspace-card p-5" id="configured-connections">
            <div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold">Configured connections</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">Department mappings are visible; credentials and provider response bodies are never returned.</p></div><span className="text-xs text-[var(--anka-muted)]">{loading ? 'Checking connections…' : readFailed ? 'Status unavailable' : `${configuredConnections.length} configured · ${retainedConnections.length} retained`}</span></div>
            <div className="mt-5 space-y-3">
              {loading ? <p className="text-sm text-[var(--anka-muted)]">Loading connectors…</p> : readFailed ? <p>Could not load saved connections. <button type="button" className={BUTTON} onClick={loadConnections}>Retry</button></p> : configuredConnections.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--anka-line)] px-5 py-10 text-center text-sm text-[var(--anka-muted)]">No connectors configured yet.</div>
              ) : connections.map((connection) => {
                const connector = CONNECTOR_CATALOG[connection.provider]
                const isOAuth = connector?.authMode === 'oauth'
                const isMeta = connection.provider === 'meta'
                const isGoogleOAuth = isOAuth && !isMeta
                return (
                  <article key={connection.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium text-[var(--anka-ink)]">{connection.display_name}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{connectorLabel(connection.provider)} · {isOAuth ? (connection.status === 'verified' ? (isMeta ? `${connection.public_config?.facebook_page_name || `Page ${connection.public_config?.facebook_page_id}`}${connection.public_config?.instagram_account_id ? ' + Instagram' : ''}` : connection.public_config?.authorized_email || 'Google account authorised') : `${isMeta ? 'Meta' : 'Google'} authorisation required`) : connection.secret_configured ? 'Secret configured' : 'Secret missing'}</p></div><Status value={connection.status} /></div>
                    <div className="mt-3 flex flex-wrap gap-2">{(connection.department_ids || []).map((departmentId) => <span key={departmentId} className="rounded-full bg-[var(--anka-surface)] px-2.5 py-1 text-[11px] text-[var(--anka-muted)]">{DEPARTMENT_LABELS[departmentId]}</span>)}</div>
                    {canManage && isGoogleOAuth && <div className="mt-4 rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-3"><GoogleReportingFields provider={connection.provider} value={reportingDrafts[connection.id] || {}} onChange={value => setReportingDrafts(current => ({ ...current, [connection.id]: value }))} /><button type="button" disabled={saving} onClick={() => saveGoogleReporting(connection)} className={`${BUTTON} mt-3`}>Save reporting scope</button></div>}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {canManage && isGoogleOAuth && <button type="button" disabled={saving} onClick={(event) => authorizeGoogle(event, connection)} className={BUTTON}>{connection.status === 'verified' ? 'Reauthorise Google' : 'Continue authorisation'}</button>}
                      {canManage && isGoogleOAuth && connection.status === 'verified' && <button type="button" disabled={saving} onClick={() => disconnectGoogle(connection)} className={BUTTON}>Disconnect Google</button>}
                      {canManage && isMeta && <button type="button" disabled={saving} onClick={(event) => authorizeMeta(event, connection)} className={BUTTON}>{connection.status === 'verified' ? 'Reauthorise Meta' : 'Continue authorisation'}</button>}
                      {canManage && isMeta && connection.status === 'verified' && <button type="button" disabled={saving} onClick={() => syncMeta(connection)} className={BUTTON}>Sync yesterday</button>}
                      {canManage && isMeta && connection.status === 'verified' && <button type="button" disabled={saving} onClick={() => disconnectMeta(connection)} className={BUTTON}>Disconnect Meta</button>}
                      {canManage && !isOAuth && <button type="button" disabled={!connection.secret_configured || testingId === connection.id} onClick={() => testConnection(connection)} className={BUTTON}>{testingId === connection.id ? 'Testing…' : 'Test connection'}</button>}
                      {canManage && !isOAuth && <button type="button" disabled={saving} onClick={() => disableConnection(connection)} className={BUTTON}>Disable</button>}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>

          <section id="connector-setup" className="h-fit workspace-card p-5">
            <h2 className="font-semibold">{selected.availability === 'available' ? `Add ${selected.label}` : selected.label}</h2>
            {selected.availability !== 'available' ? (
              <div className="mt-5 rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] p-4 text-sm leading-6 text-[var(--anka-warning)]">
                {selected.availability === 'oauth_planned' ? 'This connector needs a secure OAuth authorisation flow. It is shown in the relevant department now, but Anka OS will not request or store substitute credentials.' : 'This connector is recorded in the product catalogue and will be implemented in a later connector phase.'}
              </div>
            ) : !canManage && !loading ? <p className="mt-4 text-sm leading-6 text-[var(--anka-warning)]">Only system owners, operations admins, and executives can configure connectors.</p> : selected.authMode === 'oauth' ? (
              <form onSubmit={form.provider === 'meta' ? authorizeMeta : authorizeGoogle} className="mt-5 space-y-4">
                <div className="rounded-xl border border-[var(--anka-info)] bg-[var(--anka-surface-raised)] p-4 text-sm leading-6 text-[var(--anka-info)]">{form.provider === 'meta' ? 'Anka OS will open Meta’s consent screen and request only Facebook Page and Instagram organic read/insights permissions. It cannot publish, manage campaigns, or access ads. Tokens are encrypted before storage and are never returned to this page.' : 'Anka OS will open Google’s consent screen and request only the read/reporting permission needed for this connector. Offline access lets scheduled reporting continue after you close the browser. Tokens are encrypted before storage and are never returned to this page.'}</div>
                <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Connection name<input required value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} placeholder={`Primary ${selected.shortLabel} connection`} /></label>
                {form.provider === 'meta' ? <MetaReportingFields brands={brands} value={form} onChange={value => setForm({ ...form, ...value })} /> : <GoogleReportingFields provider={form.provider} value={form} onChange={value => setForm({ ...form, ...value })} />}
                <fieldset><legend className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Department access</legend><div className="mt-2 grid grid-cols-2 gap-2">{selected.departments.map((departmentId) => <label key={departmentId} className="flex items-center gap-2 rounded-lg border border-[var(--anka-line)] bg-[var(--anka-canvas)] px-3 py-2 text-xs text-[var(--anka-ink)]"><input type="checkbox" checked={form.department_ids.includes(departmentId)} onChange={() => toggleDepartment(departmentId)} />{DEPARTMENT_LABELS[departmentId]}</label>)}</div></fieldset>
                {form.provider === 'google_ads' && <p className="rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] p-3 text-xs leading-5 text-[var(--anka-warning)]">Google Ads reporting also requires Anka Sphere’s Google Ads developer token and an approved API access level. Account authorisation can be completed first.</p>}
                <button disabled={saving} className="w-full workspace-button workspace-button-primary disabled:opacity-50">{saving ? `Preparing ${form.provider === 'meta' ? 'Meta' : 'Google'}…` : `Continue to ${form.provider === 'meta' ? 'Meta' : 'Google'}`}</button>
              </form>
            ) : (
              <form onSubmit={saveConnection} className="mt-5 space-y-4">
                <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Connection name<input required value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} placeholder={`Primary ${selected.shortLabel} connection`} /></label>
                {form.provider === 'openai' && <datalist id="openai-text-models">{OPENAI_TEXT_MODELS.map(model => <option key={model.id} value={model.id}>{model.label} — {model.role}</option>)}</datalist>}
                {['openai', 'anthropic', 'google_gemini'].includes(form.provider) && <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Default model<input list={form.provider === 'openai' ? 'openai-text-models' : undefined} required value={form.model_id} onChange={(event) => setForm({ ...form, model_id: event.target.value })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} /></label>}
                {form.provider === 'github' && <div className="grid grid-cols-2 gap-3"><label className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Owner<input required value={form.owner} onChange={(event) => setForm({ ...form, owner: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} /></label><label className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Repository<input required value={form.repo} onChange={(event) => setForm({ ...form, repo: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} /></label></div>}
                {form.provider === 'figma' && <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">File key<input required value={form.file_key} onChange={(event) => setForm({ ...form, file_key: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} placeholder="From the Figma file URL" /></label>}
                {form.provider === 'wordpress' && <><label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Site URL<input required type="url" value={form.base_url} onChange={(event) => setForm({ ...form, base_url: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} placeholder="https://example.com" /></label><label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">WordPress username<input required value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`} /></label></>}

                {['openai', 'anthropic', 'google_gemini'].includes(form.provider) && <label className="flex items-start gap-2 rounded-xl border border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] p-3 text-xs text-[var(--anka-violet)]"><input type="checkbox" checked={form.organization_only} onChange={event => setForm(current => ({ ...current, organization_only: event.target.checked, department_ids: event.target.checked ? [] : [...selected.departments] }))} /><span>Organization-only private conversation connection. Keep it separate from department and client engagement connections.</span></label>}
                {form.provider === 'higgsfield' && <p className="rounded-xl border border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] p-3 text-xs text-[var(--anka-violet)]">This Design video connection belongs to the organization and is never mapped to a client engagement or department. Testing only reads credential access; it does not generate media or authorize spending.</p>}
                {!form.organization_only && <fieldset><legend className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Department access</legend><div className="mt-2 grid grid-cols-2 gap-2">{Object.entries(DEPARTMENT_LABELS).map(([departmentId, label]) => <label key={departmentId} className="flex items-center gap-2 rounded-lg border border-[var(--anka-line)] bg-[var(--anka-canvas)] px-3 py-2 text-xs text-[var(--anka-ink)]"><input type="checkbox" checked={form.department_ids.includes(departmentId)} onChange={() => toggleDepartment(departmentId)} />{label}</label>)}</div></fieldset>}

                <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Supabase secret name<input required value={form.secret_name} onChange={(event) => setForm({ ...form, secret_name: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} /><span className="mt-2 block font-normal normal-case leading-5 tracking-normal text-[var(--anka-muted)]">Enter the environment variable name only. Never paste the credential into Anka OS.</span></label>
                {saveFeedback && <div id="connector-save-feedback" role={saveFeedback.kind === 'error' ? 'alert' : 'status'} aria-live={saveFeedback.kind === 'error' ? 'assertive' : 'polite'} className={`rounded-xl border p-3 text-sm ${saveFeedback.kind === 'error' ? 'border-[var(--anka-danger)] text-[var(--anka-danger)]' : 'border-[var(--anka-line)] text-[var(--anka-ink)]'}`}>{saveFeedback.text}</div>}
                <button disabled={saving} aria-describedby={saveFeedback ? 'connector-save-feedback' : undefined} className="w-full workspace-button workspace-button-primary disabled:opacity-50">{saving ? 'Saving…' : 'Save connector metadata'}</button>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  )
}

function GoogleReportingFields({ provider, value, onChange }) {
  if (provider === 'google_analytics') return <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">GA4 property ID<input required inputMode="numeric" value={value.property_id || ''} onChange={event => onChange({ ...value, property_id: event.target.value.replace(/[^0-9]/g, '') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} placeholder="123456789" /></label>
  if (provider === 'google_search_console') return <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Search Console property<input required value={value.site_url || ''} onChange={event => onChange({ ...value, site_url: event.target.value })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} placeholder="sc-domain:example.com" /></label>
  if (provider === 'google_ads') return <div className="grid gap-3 md:grid-cols-2"><label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Customer ID<input required inputMode="numeric" value={value.customer_id || ''} onChange={event => onChange({ ...value, customer_id: event.target.value.replace(/[^0-9-]/g, '') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} placeholder="123-456-7890" /></label><label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Manager ID (optional)<input inputMode="numeric" value={value.login_customer_id || ''} onChange={event => onChange({ ...value, login_customer_id: event.target.value.replace(/[^0-9-]/g, '') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} /></label></div>
  return null
}

function MetaReportingFields({ brands, value, onChange }) {
  return <div className="space-y-3">
    <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Brand<select required value={value.brand_id || ''} onChange={event => onChange({ ...value, brand_id: event.target.value })} className={`${INPUT} mt-2 normal-case tracking-normal`}><option value="">Select a brand</option>{brands.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
    <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Facebook Page ID<input required inputMode="numeric" value={value.facebook_page_id || ''} onChange={event => onChange({ ...value, facebook_page_id: event.target.value.replace(/[^0-9]/g, '') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} placeholder="123456789012345" /></label>
    <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Instagram professional account ID (optional)<input inputMode="numeric" value={value.instagram_account_id || ''} onChange={event => onChange({ ...value, instagram_account_id: event.target.value.replace(/[^0-9]/g, '') })} className={`${INPUT} mt-2 font-mono normal-case tracking-normal`} placeholder="Resolved automatically when linked" /></label>
  </div>
}

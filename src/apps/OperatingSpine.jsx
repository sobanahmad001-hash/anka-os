import { legacyWorkEnabled, projectWorkPath } from '../config/sphereWork.js'
import WebsiteStarterPanel from '../components/WebsiteStarterPanel.jsx'
import DescriptionDisclosure from '../components/DescriptionDisclosure.jsx'
import _WorkspaceDialog from '../components/WorkspaceDialog.jsx'
import WorkshopModelMappingPanel from '../components/WorkshopModelMappingPanel.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'

import DevelopmentTrackingPanel from '../components/DevelopmentTrackingPanel.jsx'
import OrganizationGate from '../components/OrganizationGate.jsx'
import PipelineTemplateDraftPanel from '../components/PipelineTemplateDraftPanel.jsx'
import PipelineExecutionDefinitionPanel from '../components/PipelineExecutionDefinitionPanel.jsx'
import PipelineRunIntentPanel from '../components/PipelineRunIntentPanel.jsx'
import ProjectPipelineConfigurationPanel from '../components/ProjectPipelineConfigurationPanel.jsx'
import PipelineTemplateJourneyPreview from '../components/PipelineTemplateJourneyPreview.jsx'
import PortfolioDashboard from '../components/PortfolioDashboard.jsx'
import WorkItemsPanel from '../components/WorkItemsPanel.jsx'
import ClientWorkDirectory from './ClientWorkDirectory.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useOrganization } from '../context/OrganizationContext.jsx'
import { OPERATING_DEPARTMENTS, pipelineDepartmentFlags } from '../data/operatingSpineRepository.js'
import { operatingSpine } from '../data/operatingSpine.js'
import { canShowAuthorityAdministration } from '../data/authorityAdministration.js'
import { pipelineTemplates } from '../data/pipelineTemplates.js'

const INPUT = 'w-full rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] px-3.5 py-2.5 text-sm text-[var(--anka-ink)] transition focus:border-[var(--anka-focus)] focus:ring-2 focus:ring-[var(--anka-focus)]'
const LABEL = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--anka-muted)]'
const EMPTY_ASSET = { asset_kind: 'brand_context', name: '', source_url: '', notes: '' }
const INITIAL_CLIENT = { name: '', legalName: '', primaryEmail: '', websiteUrl: '', industry: '', brandName: '', brandDescription: '' }
const INITIAL_BRAND = { clientId: '', name: '', description: '', websiteUrl: '' }
const INITIAL_ENGAGEMENT = {
  clientId: '', brandId: '', name: '', engagementType: 'project', objective: '',
  leadOwnerId: '', startDate: '', targetDate: '', serviceIds: [], serviceOwners: {},
  existingAssets: [], pipelineTemplateVersionId: '', originalServiceIds: [], requestId: '',
}

const labelize = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase())

export default function OperatingSpine(props) {
  if (props.initialView === 'clients') return <ClientWorkDirectory />
  return <OrganizationGate><ScopedOperatingSpine {...props} /></OrganizationGate>
}

function ScopedOperatingSpine({ initialView = 'engagements' }) {
  const { user } = useAuth()
  const { activeOrganizationId, activeMembership, scopeRevision, requestSignal, handleOrganizationAccessError } = useOrganization()
  const [searchParams] = useSearchParams()
  const requestedEngagementId = searchParams.get('engagement') || ''
  const requestedWorkspaceTab = searchParams.get('tab') || 'overview'
  const returnProjectId = searchParams.get('project') || ''
  const [view, setView] = useState(()=>searchParams.get('view')==='services'&&canShowAuthorityAdministration(activeMembership)?'services':initialView)
  const [clients, setClients] = useState([])
  const [services, setServices] = useState([])
  const [owners, setOwners] = useState([])
  const [portfolioSnapshot, setPortfolioSnapshot] = useState({ engagements: [], workItems: [], stages: [] })
  const [workspace, setWorkspace] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modal, setModal] = useState('')
  const [clientForm, setClientForm] = useState(INITIAL_CLIENT)
  const [brandForm, setBrandForm] = useState(INITIAL_BRAND)
  const [engagementForm, setEngagementForm] = useState(INITIAL_ENGAGEMENT)
  const [templateCatalog, setTemplateCatalog] = useState({ templates: [], versions: [], selections: [], publications: [], approvals: [] })
  const [templateLoadError, setTemplateLoadError] = useState('')
  const [journeyPreview, setJourneyPreview] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const catalogGeneration = useRef(0)
  const workspaceGeneration = useRef(0)
  const previewGeneration = useRef(0)

  useEffect(() => {
    loadAll(requestSignal)
    if (requestedEngagementId) openEngagement(requestedEngagementId, { signal: requestSignal })
    return () => {
      catalogGeneration.current += 1
      workspaceGeneration.current += 1
      previewGeneration.current += 1
    }
    // The organization gate remounts this subtree on the same scope boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrganizationId, scopeRevision, requestSignal, requestedEngagementId])

  const ownerOptions = useMemo(() => owners.map(owner => ({
    id: owner.user_id,
    label: owner.profile?.full_name || owner.profile?.email || owner.user_id,
    department: owner.department_id || owner.profile?.department,
  })), [owners])

  const selectedClient = clients.find(client => client.id === engagementForm.clientId)
  const availableBrands = selectedClient?.brands || []

  function invalidateJourneyPreview() {
    previewGeneration.current += 1
    setJourneyPreview(null)
    setPreviewLoading(false)
    setPreviewError('')
  }

  async function loadAll(signal = requestSignal) {
    const generation = ++catalogGeneration.current
    setLoading(true)
    setError('')
    try {
      const options = { signal }
      const [operatingResult, templateResult, coverage] = await Promise.allSettled([
        Promise.all([
          operatingSpine.listClientsAndBrands(activeOrganizationId, options),
          operatingSpine.listServices(activeOrganizationId, options),
          operatingSpine.listOwners(activeOrganizationId, options),
          operatingSpine.getPortfolioSnapshot(activeOrganizationId, options),
        ]),
        pipelineTemplates.list(activeOrganizationId, options),
        activeMembership?.role === 'system_owner'
          ? pipelineTemplates.ownerDepartments(activeOrganizationId, options) : null,
      ])
      if (signal.aborted || generation !== catalogGeneration.current) return
      if (operatingResult.status === 'rejected') throw operatingResult.reason
      const [clientRows, serviceRows, ownerRows, portfolioRows] = operatingResult.value
      setClients(clientRows || [])
      setServices(serviceRows || [])
      setOwners(ownerRows || [])
      setPortfolioSnapshot(portfolioRows || { engagements: [], workItems: [], stages: [] })
      setTemplateCatalog(templateResult.status === 'fulfilled' && templateResult.value
        ? { ...templateResult.value, ownerId: user?.id, ownerDepartments: coverage.value, coverageFailed: coverage.status === 'rejected' }
        : { templates: [], versions: [], selections: [], publications: [], approvals: [] })
      setTemplateLoadError(templateResult.status === 'rejected' ? templateResult.reason?.message || 'Pipeline preset read failed' : '')
      if (templateResult.status === 'rejected') handleOrganizationAccessError(templateResult.reason)
    } catch (loadError) {
      if (signal.aborted || generation !== catalogGeneration.current) return
      handleOrganizationAccessError(loadError)
      setError(loadError.message)
    } finally {
      if (!signal.aborted && generation === catalogGeneration.current) setLoading(false)
    }
  }

  async function createClient(event) {
    event.preventDefault()
    if (!user?.id) return
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await operatingSpine.createClient(clientForm, user.id, activeOrganizationId, { signal: requestSignal })
      if (requestSignal.aborted) return
      setClientForm(INITIAL_CLIENT)
      setModal('')
      setNotice(`${result.client.name} and ${result.brand.name} are ready for engagements.`)
      await loadAll()
    } catch (saveError) {
      if (!requestSignal.aborted) { handleOrganizationAccessError(saveError); setError(saveError.message) }
    } finally { if (!requestSignal.aborted) setSaving(false) }
  }

  async function createBrand(event) {
    event.preventDefault()
    if (!user?.id) return
    setSaving(true); setError(''); setNotice('')
    try {
      const brand = await operatingSpine.createBrand(brandForm, user.id, activeOrganizationId, { signal: requestSignal })
      if (requestSignal.aborted) return
      setBrandForm(INITIAL_BRAND)
      setModal('')
      setNotice(`${brand.name} was added to the client registry.`)
      await loadAll()
    } catch (saveError) {
      if (!requestSignal.aborted) { handleOrganizationAccessError(saveError); setError(saveError.message) }
    } finally { if (!requestSignal.aborted) setSaving(false) }
  }

  function chooseClient(clientId) {
    const client = clients.find(item => item.id === clientId)
    const brandId = client?.brands?.find(brand => brand.is_default)?.id || client?.brands?.[0]?.id || ''
    setEngagementForm(current => ({ ...current, clientId, brandId }))
  }

  function toggleService(serviceId) {
    invalidateJourneyPreview()
    setEngagementForm(current => {
      const selected = current.serviceIds.includes(serviceId)
      const serviceIds = selected
        ? current.serviceIds.filter(id => id !== serviceId)
        : [...current.serviceIds, serviceId]
      const serviceOwners = { ...current.serviceOwners }
      if (selected) delete serviceOwners[serviceId]
      return { ...current, serviceIds, serviceOwners }
    })
  }

  function setServiceOwner(serviceId, ownerId) {
    setEngagementForm(current => ({
      ...current,
      serviceOwners: { ...current.serviceOwners, [serviceId]: ownerId },
    }))
  }

  function addAsset() {
    invalidateJourneyPreview()
    setEngagementForm(current => ({ ...current, existingAssets: [...current.existingAssets, { ...EMPTY_ASSET }] }))
  }

  function updateAsset(index, field, value) {
    invalidateJourneyPreview()
    setEngagementForm(current => ({
      ...current,
      existingAssets: current.existingAssets.map((asset, assetIndex) => assetIndex === index ? { ...asset, [field]: value } : asset),
    }))
  }

  function removeAsset(index) {
    invalidateJourneyPreview()
    setEngagementForm(current => ({ ...current, existingAssets: current.existingAssets.filter((_, assetIndex) => assetIndex !== index) }))
  }

  async function createEngagement(event) {
    event.preventDefault()
    setSaving(true); setError(''); setNotice('')
    try {
      const result = engagementForm.pipelineTemplateVersionId
        ? await pipelineTemplates.compose({
          ...engagementForm,
          requestId: engagementForm.requestId || crypto.randomUUID(),
          previewRuleSha256: journeyPreview?.preview_rule_sha256,
        }, activeOrganizationId, { signal: requestSignal })
        : await operatingSpine.composeEngagement(engagementForm, activeOrganizationId, { signal: requestSignal })
      const engagementId = result?.engagement_id || result
      if (requestSignal.aborted) return
      setEngagementForm(INITIAL_ENGAGEMENT)
      invalidateJourneyPreview()
      setModal('')
      await loadAll()
      await openEngagement(engagementId)
      setNotice('Engagement created with only the selected service stages and required context gates.')
    } catch (saveError) {
      if (!requestSignal.aborted) { handleOrganizationAccessError(saveError); setError(saveError.message) }
    } finally { if (!requestSignal.aborted) setSaving(false) }
  }

  async function createPipelineDraft(input) {
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await pipelineTemplates.createVersion(input, activeOrganizationId, { signal: requestSignal })
      if (requestSignal.aborted) return false
      await loadAll()
      if (requestSignal.aborted) return false
      setNotice(`Draft preset version ${result?.version_number || ''} saved. Publication is a separate governed step.`)
      return true
    } catch (saveError) {
      if (!requestSignal.aborted) {
        handleOrganizationAccessError(saveError)
        setError(saveError.message)
      }
      return false
    } finally {
      if (!requestSignal.aborted) setSaving(false)
    }
  }
  async function approvePipelineDepartment(versionId, departmentId) {
    setSaving(true); setError(''); setNotice('')
    try {
      await pipelineTemplates.approveDepartment(versionId, departmentId, { signal: requestSignal })
      if (requestSignal.aborted) return
      await loadAll()
      if (!requestSignal.aborted) setNotice(`Department ${departmentId} approval recorded for the exact preset version.`)
    } catch (actionError) {
      if (!requestSignal.aborted) { handleOrganizationAccessError(actionError); setError(actionError.message) }
    } finally { if (!requestSignal.aborted) setSaving(false) }
  }

  async function publishPipelineVersion(versionId, websitePageMarketing = false) {
    setSaving(true); setError(''); setNotice('')
    try {
      if (websitePageMarketing) await pipelineTemplates.publishWebsitePageMarketing(activeOrganizationId, versionId, { signal: requestSignal })
      else await pipelineTemplates.publishVersion(versionId, { signal: requestSignal })
      if (requestSignal.aborted) return
      await loadAll()
      if (!requestSignal.aborted) setNotice('Exact preset version published.')
    } catch (actionError) {
      if (!requestSignal.aborted) { handleOrganizationAccessError(actionError); setError(actionError.message) }
    } finally { if (!requestSignal.aborted) setSaving(false) }
  }

  function chooseTemplate(versionId) {
    const selections = templateCatalog.selections
      .filter(item => item.pipeline_template_version_id === versionId)
      .sort((left, right) => left.position - right.position)
      .map(item => item.service_id)
    invalidateJourneyPreview()
    setEngagementForm(current => ({
      ...current,
      pipelineTemplateVersionId: versionId,
      originalServiceIds: selections,
      serviceIds: selections,
      serviceOwners: {},
      requestId: versionId ? crypto.randomUUID() : '',
    }))
  }

  async function previewTemplateJourney() {
    const generation = ++previewGeneration.current
    setPreviewLoading(true)
    setPreviewError('')
    setJourneyPreview(null)
    try {
      const preview = await pipelineTemplates.preview({
        pipelineTemplateVersionId: engagementForm.pipelineTemplateVersionId,
        originalServiceIds: engagementForm.originalServiceIds,
        serviceIds: engagementForm.serviceIds,
        existingAssets: engagementForm.existingAssets,
      }, activeOrganizationId, { signal: requestSignal })
      if (!requestSignal.aborted && generation === previewGeneration.current) setJourneyPreview(preview)
    } catch (previewFailure) {
      if (!requestSignal.aborted && generation === previewGeneration.current) {
        handleOrganizationAccessError(previewFailure)
        setPreviewError(previewFailure.message)
      }
    } finally {
      if (!requestSignal.aborted && generation === previewGeneration.current) setPreviewLoading(false)
    }
  }

  async function openEngagement(id, { quiet = false, signal = requestSignal } = {}) {
    const generation = ++workspaceGeneration.current
    if (!quiet) setLoading(true)
    setError('')
    try {
      const nextWorkspace = await operatingSpine.getEngagement(id, activeOrganizationId, { signal })
      if (signal.aborted || generation !== workspaceGeneration.current) return
      setWorkspace(nextWorkspace)
    } catch (loadError) {
      if (signal.aborted || generation !== workspaceGeneration.current) return
      handleOrganizationAccessError(loadError)
      setError(loadError.message)
    } finally {
      if (!quiet && !signal.aborted && generation === workspaceGeneration.current) setLoading(false)
    }
  }

  if (loading) return <div className="flex h-full items-center justify-center"><div className="h-9 w-9 animate-spin rounded-full border-2 border-[var(--anka-line)] border-t-[var(--anka-violet)]" /></div>

  if (workspace) return <EngagementWorkspace workspace={workspace} owners={ownerOptions} organizationId={activeOrganizationId} membership={activeMembership} signal={requestSignal} initialTab={requestedWorkspaceTab} returnProjectId={returnProjectId} onRefresh={() => openEngagement(workspace.engagement.id, { quiet: true })} onBack={() => setWorkspace(null)} />

  return (
    <div className="h-full overflow-y-auto bg-[var(--anka-canvas)] text-[var(--anka-ink)]">
      <div className="workspace-page workspace-container">
        <header className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="workspace-eyebrow">Operating Spine</p>
            <h1 className="workspace-title">Client → Brand → Engagement</h1>
            <p className="workspace-description">Existing commercial context and journeys remain here. New projects begin as governed drafts in Projects.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setModal('client')} className="rounded-xl border border-[var(--anka-line)] px-4 py-2.5 text-sm font-semibold text-[var(--anka-ink)] hover:bg-[var(--anka-surface-raised)]">New client</button>
            {canShowAuthorityAdministration(activeMembership) && <Link to="/sphere/portfolio" className="rounded-xl workspace-button workspace-button-primary px-4 py-2.5 text-sm font-semibold">New draft project</Link>}
          </div>
        </header>

        <nav aria-label="Client and engagement views" className="mt-4 flex gap-2 overflow-x-auto border-b border-[var(--anka-line)]">
          {[['engagements', 'Engagements'], ['clients', 'Clients & Brands'], ['services', 'Service Catalogue']].map(([id, label]) => (
            <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${view === id ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)]'}`}>{label}</button>
          ))}
        </nav>

        {error && <div className="mt-5 rounded-xl border border-[var(--anka-danger)] bg-[var(--anka-danger-soft)] px-4 py-3 text-sm text-[var(--anka-danger)]">{error}</div>}
        {notice && <div className="mt-5 rounded-xl border border-[var(--anka-success)] bg-[var(--anka-success-soft)] px-4 py-3 text-sm text-[var(--anka-success)]">{notice}</div>}

        {view === 'engagements' && <PortfolioDashboard snapshot={portfolioSnapshot} owners={ownerOptions} onOpen={openEngagement} onRefresh={() => loadAll()} supportNote="Partial journeys supported." />}
        {view === 'clients' && <ClientRegistry clients={clients} onNewBrand={clientId => { setBrandForm({ ...INITIAL_BRAND, clientId }); setModal('brand') }} />}
        {view === 'services' && <><WebsiteStarterPanel key={`${activeOrganizationId}/${user?.id}/${scopeRevision}`} organizationId={activeOrganizationId} actorId={user?.id} membership={activeMembership} signal={requestSignal} onPublished={() => loadAll()} /><ServiceCatalogue services={services} /><PipelineTemplateDraftPanel catalog={templateCatalog} services={services} membership={activeMembership} onCreate={createPipelineDraft} onApprove={approvePipelineDepartment} onPublish={publishPipelineVersion} onRefresh={() => loadAll()} busy={saving} loadError={templateLoadError} /><details id="advanced-execution-definitions" className="workspace-card p-4"><summary className="font-semibold">Advanced · execution definitions</summary><PipelineExecutionDefinitionPanel organizationId={activeOrganizationId} catalog={templateCatalog} services={services} membership={activeMembership} signal={requestSignal} /></details></>}
      </div>

      {modal === 'client' && <Modal busy={Boolean(saving)} title="Create client and first brand" onClose={() => setModal('')}><ClientForm form={clientForm} setForm={setClientForm} onSubmit={createClient} saving={saving} /></Modal>}
      {modal === 'brand' && <Modal busy={Boolean(saving)} title="Add brand" onClose={() => setModal('')}><BrandForm form={brandForm} setForm={setBrandForm} clients={clients} onSubmit={createBrand} saving={saving} /></Modal>}
      {modal === 'engagement' && <Modal busy={Boolean(saving)} title="Compose engagement" onClose={() => setModal('')} wide><EngagementComposer form={engagementForm} setForm={setEngagementForm} clients={clients} brands={availableBrands} services={services} owners={ownerOptions} chooseClient={chooseClient} toggleService={toggleService} setServiceOwner={setServiceOwner} addAsset={addAsset} updateAsset={updateAsset} removeAsset={removeAsset} onSubmit={createEngagement} saving={saving} templateCatalog={templateCatalog} chooseTemplate={chooseTemplate} journeyPreview={journeyPreview} previewLoading={previewLoading} previewError={previewError} onPreview={previewTemplateJourney} /></Modal>}
    </div>
  )
}

function ClientRegistry({ clients, onNewBrand }) {
  return <section className="mt-6 grid gap-4 xl:grid-cols-2">{clients.map(client => <article key={client.id} className="workspace-card p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs text-[var(--anka-violet)]">Client</p><h2 className="mt-1 text-lg font-semibold">{client.name}</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">{client.legal_name || client.industry || 'No additional details'}</p>{client.canonical_client_id && <Link to={`/sphere/clients/${client.canonical_client_id}`} className="mt-2 inline-block text-xs font-medium text-[var(--anka-violet)] hover:text-[var(--anka-ink)]">Open client workspace →</Link>}</div><button onClick={() => onNewBrand(client.id)} className="rounded-lg border border-[var(--anka-line)] px-3 py-2 text-xs font-semibold">Add brand</button></div><div className="mt-5 space-y-2">{client.brands?.map(brand => <div key={brand.id} className="flex items-center justify-between rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-3"><div><p className="text-sm font-medium">{brand.name}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{brand.description || 'Reusable brand context'}</p></div>{brand.is_default && <Badge>Default</Badge>}</div>)}</div></article>)}</section>
}

function ServiceCatalogue({ services }) {
  return <section className="mt-6 grid gap-5 xl:grid-cols-2">{OPERATING_DEPARTMENTS.map(department => <article key={department.id} className="workspace-card p-5"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--anka-violet)]">{department.name}</p><div className="mt-4 grid gap-2">{services.filter(service => service.department_id === department.id).map(service => <div key={service.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-3"><p className="text-sm font-semibold">{service.name}</p><p className="mt-1 text-xs leading-5 text-[var(--anka-muted)]">{service.description}</p></div>)}</div></article>)}</section>
}

function EngagementWorkspace({ workspace, owners, organizationId, membership, signal, initialTab = 'overview', returnProjectId = '', onRefresh, onBack }) {
  const [tab, setTab] = useState(initialTab)
  const {user}=useAuth()
  const [nativeBuildBusy,setNativeBuildBusy]=useState(false)
  useEffect(()=>{if(!nativeBuildBusy)return;const guard=e=>{e.preventDefault();if(e.type==='beforeunload')e.returnValue=''};window.addEventListener('beforeunload',guard);window.addEventListener('anka:organization-change',guard);return()=>{window.removeEventListener('beforeunload',guard);window.removeEventListener('anka:organization-change',guard)}},[nativeBuildBusy])
  if (tab === 'work' && !legacyWorkEnabled) return <Navigate replace to={projectWorkPath(workspace.engagement.project_id)} />
  const stageById = new Map(workspace.stages.map(stage => [stage.id, stage]))
  const hasDevelopment = workspace.services.some(item => item.status === 'active' && item.service_catalog?.department_id === 'development')

  return <div className="h-full overflow-y-auto bg-[var(--anka-canvas)] text-[var(--anka-ink)]"><div className="workspace-page workspace-container">
    <button disabled={nativeBuildBusy} onClick={()=>{if(!nativeBuildBusy)onBack()}} className="text-sm text-[var(--anka-muted)] hover:text-[var(--anka-ink)]">← Back to engagements</button>{returnProjectId && <Link to={`/sphere/workspace/projects/${encodeURIComponent(returnProjectId)}`} onClick={e=>{if(nativeBuildBusy)e.preventDefault()}} className="ml-4 text-sm text-[var(--anka-violet)] hover:text-[var(--anka-ink)]">Back to project</Link>}
    <header className="mt-5 flex items-start justify-between gap-3"><div className="min-w-0 flex-1 [overflow-wrap:anywhere]"><p className="text-xs text-[var(--anka-violet)]">{workspace.engagement.agency_clients?.name} · {workspace.engagement.brands?.name}</p><h1 className="workspace-title">{workspace.engagement.name}</h1></div><div className="shrink-0"><Badge>{labelize(workspace.engagement.status)}</Badge></div></header>
    <DescriptionDisclosure key={workspace.engagement.id} text={workspace.engagement.objective || 'No objective recorded.'} label="Engagement objective" />
    <div className="mt-7 grid gap-3 sm:grid-cols-4"><Metric label="Services" value={workspace.services.length} /><Metric label="Journey stages" value={workspace.stages.length} /><Metric label="Dependencies" value={workspace.dependencies.length} /><Metric label="Scoped connectors" value={workspace.connectors.length} /></div>
    <WorkshopModelMappingPanel organizationId={organizationId} projectId={workspace.engagement.project_id} engagementId={workspace.engagement.id} membership={membership} />
    <nav className="mt-7 flex gap-2 overflow-x-auto border-b border-[var(--anka-line)]">
      <button disabled={nativeBuildBusy} onClick={() => {if(!nativeBuildBusy)setTab('overview')}} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'overview' ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)]'}`}>Overview</button>
      <button disabled={nativeBuildBusy} onClick={() => {if(!nativeBuildBusy)setTab('pipeline')}} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'pipeline' ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)]'}`}>Pipeline</button>
      <button disabled={nativeBuildBusy} onClick={() => {if(!nativeBuildBusy)setTab('work')}} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'work' ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)]'}`}>Project work</button>
      {hasDevelopment && <button disabled={nativeBuildBusy} onClick={() => {if(!nativeBuildBusy)setTab('development')}} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'development' ? 'border-[var(--anka-info)] text-[var(--anka-info)]' : 'border-transparent text-[var(--anka-muted)]'}`}>Development</button>}
    </nav>
    {tab === 'pipeline' ? <PipelineWorkspace workspace={workspace} organizationId={organizationId} membership={membership} signal={signal} /> : legacyWorkEnabled && tab === 'work' ? <WorkItemsPanel workspace={workspace} owners={owners} organizationId={organizationId} signal={signal} onRefresh={onRefresh} /> : tab === 'development' && hasDevelopment ? <DevelopmentTrackingPanel workspace={workspace} onRefresh={onRefresh} organizationId={organizationId} actorId={user?.id} membership={membership} signal={signal} onNavigationBusyChange={setNativeBuildBusy} /> : <div className="mt-7 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <section className="workspace-card p-5"><h2 className="font-semibold">Instantiated journey</h2><p className="mt-1 text-xs text-[var(--anka-muted)]">Only selected service stages and unresolved short prerequisites appear.</p><div className="mt-5 space-y-3">{workspace.stages.map((stage, index) => { const blockers = workspace.dependencies.filter(item => item.stage_instance_id === stage.id).map(item => stageById.get(item.depends_on_stage_instance_id)?.name).filter(Boolean); return <div key={stage.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-4"><div className="flex items-center gap-3"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--anka-violet-soft)] text-xs font-semibold text-[var(--anka-violet)]">{index + 1}</span><div className="flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{stage.name}</p>{stage.stage_kind === 'short_prerequisite' && <Badge>Short prerequisite</Badge>}</div><p className="mt-1 text-xs text-[var(--anka-muted)]">{labelize(stage.accountable_department_id)} · {labelize(stage.status)}</p>{blockers.length > 0 && <p className="mt-2 text-xs text-[var(--anka-warning)]">Depends on: {blockers.join(', ')}</p>}</div></div></div> })}</div></section>
      <div className="space-y-6"><Panel title="Activated services">{workspace.services.map(item => <Record key={item.id} title={item.service_catalog?.name} note={`${labelize(item.service_catalog?.department_id)} · ${labelize(item.status)}`} />)}</Panel><Panel title="Prerequisite record">{workspace.prerequisites.length ? workspace.prerequisites.map(item => <Record key={item.id} title={labelize(item.prerequisite_key)} note={`${labelize(item.satisfaction_method)} · ${labelize(item.status)}`} />) : <p className="text-sm text-[var(--anka-muted)]">No additional prerequisite was required.</p>}</Panel><Panel title="Existing assets">{workspace.assets.length ? workspace.assets.map(item => <Record key={item.id} title={item.name} note={labelize(item.asset_kind)} />) : <p className="text-sm text-[var(--anka-muted)]">No assets supplied.</p>}</Panel><Panel title="Audit trail">{workspace.events.map(item => <Record key={item.id} title={labelize(item.event_type)} note={new Date(item.occurred_at).toLocaleString()} />)}</Panel></div>
    </div>}
  </div></div>
}

function PipelineWorkspace({ workspace, organizationId, membership, signal }) {
  const contentRequests = workspace.pipeline?.contentRequests || []
  const contentQueueEntries = workspace.pipeline?.contentQueueEntries || []
  const workItems = workspace.pipeline?.workItems || []
  const designPages = workspace.pipeline?.design?.pageDesigns || []
  const designExportJobs = workspace.pipeline?.design?.wordpressExportJobs || []
  const engagementId = workspace.engagement.id
  const { content: hasContent, design: hasDesign, marketing: hasMarketing } = pipelineDepartmentFlags(workspace.services)
  const workItemsByDepartment = workItems.reduce((acc, item) => {
    const department = item.department_id || 'unassigned'
    acc[department] = (acc[department] || 0) + 1
    return acc
  }, {})

  return (
    <div className="mt-7 grid gap-6 xl:grid-cols-[1.2fr_1fr]">
      <section className="workspace-card p-5">
        <h2 className="font-semibold">Pipeline snapshot</h2>
        <p className="mt-1 text-xs text-[var(--anka-muted)]">Read-only visibility into cross-department touchpoints tied to this engagement.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Metric label="Journey stages" value={workspace.stages.length} />
          {hasContent && <><Metric label="Content requests" value={contentRequests.length} /><Metric label="Content queue entries" value={contentQueueEntries.length} /></>}
          <Metric label="Work items" value={workItems.length} />
          {hasDesign && <><Metric label="Design pages" value={designPages.length} /><Metric label="Design exports" value={designExportJobs.length} /></>}
        </div>
        <div className="mt-6 grid gap-3">
          {hasContent && <ActionLink to={`/sphere/content/studio?engagement=${engagementId}`} text="Open content studio with engagement context" />}
          {hasDesign && <ActionLink to={`/sphere/design/workshop?engagement=${engagementId}`} text="Open design workshop with engagement context" />}
          {hasMarketing && <ActionLink to={`/sphere/marketing/studio?engagement=${engagementId}`} text="Open marketing studio with engagement context" />}
          <ActionLink to={`/sphere/engagements?engagement=${engagementId}&tab=work`} text="Open project work" />
        </div>
      </section>
      <div className="space-y-6">
        <ProjectPipelineConfigurationPanel organizationId={organizationId} engagement={workspace.engagement} services={workspace.services} membership={membership} signal={signal} />
        <PipelineRunIntentPanel organizationId={organizationId} engagement={workspace.engagement} assets={workspace.assets} workItems={workItems} membership={membership} signal={signal} />
        <Panel title="Journey stage status">
          {workspace.stages.length
            ? workspace.stages.map(stage => <Record key={stage.id} title={stage.name} note={`${labelize(stage.accountable_department_id)} · ${labelize(stage.status)}`} to={`/sphere/engagements?engagement=${engagementId}&tab=work`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No journey stages are active for this engagement.</p>}
        </Panel>
        <Panel title="Department work item coverage">
          {Object.entries(workItemsByDepartment).length
            ? Object.entries(workItemsByDepartment).map(([department, count]) => <Record key={department} title={labelize(department)} note={`${count} active item${count === 1 ? '' : 's'}`} to={`/sphere/engagements?engagement=${engagementId}&tab=work`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No active work items recorded against this engagement yet.</p>}
        </Panel>
        {hasContent && <><Panel title="Most recent content requests">
          {contentRequests.slice(0, 4).length
            ? contentRequests.slice(0, 4).map(item => <Record key={item.id} title={labelize(item.format)} note={`${labelize(item.status)} · ${new Date(item.created_at).toLocaleString()}`} to={`/sphere/content/studio?engagement=${engagementId}`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No content requests yet.</p>}
        </Panel><Panel title="Most recent content queue entries">
          {contentQueueEntries.slice(0, 4).length
            ? contentQueueEntries.slice(0, 4).map(item => <Record key={item.id} title={labelize(item.format)} note={labelize(item.status)} to={`/sphere/content/studio?engagement=${engagementId}`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No engagement-linked queue entries yet.</p>}
        </Panel></>}
        {hasDesign && <><Panel title="Website page designs">
          {designPages.slice(0, 4).length
            ? designPages.slice(0, 4).map(item => <Record key={item.id} title={item.slug} note={labelize(item.status)} to={`/sphere/design/workshop?engagement=${engagementId}`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No website page designs yet.</p>}
        </Panel><Panel title="WordPress export jobs">
          {designExportJobs.slice(0, 4).length
            ? designExportJobs.slice(0, 4).map(item => <Record key={item.id} title={labelize(item.provider)} note={labelize(item.status)} to={`/sphere/design/workshop?engagement=${engagementId}`} />)
            : <p className="text-sm text-[var(--anka-muted)]">No export jobs yet.</p>}
        </Panel></>}
      </div>
    </div>
  )
}
function ClientForm({ form, setForm, onSubmit, saving }) { return <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2"><Field label="Client name"><input required className={INPUT} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field><Field label="Legal name"><input className={INPUT} value={form.legalName} onChange={e => setForm({ ...form, legalName: e.target.value })} /></Field><Field label="Primary email"><input type="email" className={INPUT} value={form.primaryEmail} onChange={e => setForm({ ...form, primaryEmail: e.target.value })} /></Field><Field label="Website"><input type="url" className={INPUT} value={form.websiteUrl} onChange={e => setForm({ ...form, websiteUrl: e.target.value })} /></Field><Field label="Industry"><input className={INPUT} value={form.industry} onChange={e => setForm({ ...form, industry: e.target.value })} /></Field><Field label="First brand"><input required className={INPUT} value={form.brandName} onChange={e => setForm({ ...form, brandName: e.target.value })} /></Field><div className="sm:col-span-2"><Field label="Brand description"><textarea rows="3" className={INPUT} value={form.brandDescription} onChange={e => setForm({ ...form, brandDescription: e.target.value })} /></Field></div><button disabled={saving} className="sm:col-span-2 rounded-xl workspace-button workspace-button-primary px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Create client and brand</button></form> }

function BrandForm({ form, setForm, clients, onSubmit, saving }) { return <form onSubmit={onSubmit} className="space-y-4"><Field label="Client"><select required className={INPUT} value={form.clientId} onChange={e => setForm({ ...form, clientId: e.target.value })}><option value="">Select client</option>{clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}</select></Field><Field label="Brand name"><input required className={INPUT} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field><Field label="Website"><input type="url" className={INPUT} value={form.websiteUrl} onChange={e => setForm({ ...form, websiteUrl: e.target.value })} /></Field><Field label="Description"><textarea rows="3" className={INPUT} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field><button disabled={saving} className="w-full rounded-xl workspace-button workspace-button-primary px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Add brand</button></form> }

function EngagementComposer({ form, setForm, clients, brands, services, owners, chooseClient, toggleService, setServiceOwner, addAsset, updateAsset, removeAsset, onSubmit, saving, templateCatalog, chooseTemplate, journeyPreview, previewLoading, previewError, onPreview }) {
  const publishedVersionIds = new Set(templateCatalog.publications.map(item => item.pipeline_template_version_id))
  const templateById = new Map(templateCatalog.templates.map(item => [item.id, item]))
  const publishedVersions = templateCatalog.versions.filter(item => publishedVersionIds.has(item.id))
  return <form onSubmit={onSubmit} className="space-y-7"><section><Field label="Pipeline template (optional)"><select className={INPUT} value={form.pipelineTemplateVersionId} onChange={event => chooseTemplate(event.target.value)}><option value="">Direct service selection</option>{publishedVersions.map(version => <option key={version.id} value={version.id}>{templateById.get(version.pipeline_template_id)?.slug || 'Pipeline'} · v{version.version_number} · {version.name}</option>)}</select></Field><p className="mt-2 text-xs text-[var(--anka-muted)]">Templates provide a reusable service preset. Current canonical rules still determine the journey.</p></section><section className="grid gap-4 sm:grid-cols-2"><Field label="Client"><select required className={INPUT} value={form.clientId} onChange={e => chooseClient(e.target.value)}><option value="">Select client</option>{clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}</select></Field><Field label="Brand"><select required className={INPUT} value={form.brandId} onChange={e => setForm({ ...form, brandId: e.target.value })}><option value="">Select brand</option>{brands.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></Field><Field label="Engagement name"><input required className={INPUT} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field><Field label="Commercial type"><select className={INPUT} value={form.engagementType} onChange={e => setForm({ ...form, engagementType: e.target.value })}><option value="project">Project</option><option value="retainer">Retainer</option></select></Field><Field label="Lead owner"><select className={INPUT} value={form.leadOwnerId} onChange={e => setForm({ ...form, leadOwnerId: e.target.value })}><option value="">Use current user</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.label}</option>)}</select></Field><div className="grid grid-cols-2 gap-3"><Field label="Start date"><input type="date" className={INPUT} value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} /></Field><Field label="Target date"><input type="date" className={INPUT} value={form.targetDate} onChange={e => setForm({ ...form, targetDate: e.target.value })} /></Field></div><div className="sm:col-span-2"><Field label="Objective"><textarea rows="3" className={INPUT} value={form.objective} onChange={e => setForm({ ...form, objective: e.target.value })} /></Field></div></section><section><div className="flex items-end justify-between"><div><h3 className="font-semibold">Purchased services</h3><p className="mt-1 text-xs text-[var(--anka-muted)]">Choose any combination. Unselected departments and stages are not created.</p></div><Badge>{form.serviceIds.length} selected</Badge></div><div className="mt-4 grid gap-4 lg:grid-cols-2">{OPERATING_DEPARTMENTS.map(department => <div key={department.id} className="rounded-2xl border border-[var(--anka-line)] p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[var(--anka-violet)]">{department.name}</p><div className="mt-3 space-y-2">{services.filter(service => service.department_id === department.id).map(service => { const selected = form.serviceIds.includes(service.id); return <div key={service.id} className={`rounded-xl border p-3 ${selected ? 'border-[var(--anka-violet)] bg-[var(--anka-violet-soft)]' : 'border-[var(--anka-line)] bg-[var(--anka-surface)]'}`}><label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1" checked={selected} onChange={() => toggleService(service.id)} /><span><span className="block text-sm font-medium">{service.name}</span><span className="mt-1 block text-xs leading-5 text-[var(--anka-muted)]">{service.description}</span></span></label>{selected && <select aria-label={`Owner for ${service.name}`} className={`${INPUT} mt-3`} value={form.serviceOwners[service.id] || ''} onChange={e => setServiceOwner(service.id, e.target.value)}><option value="">Use engagement lead</option>{owners.filter(owner => !owner.department || owner.department === department.id).map(owner => <option key={owner.id} value={owner.id}>{owner.label}</option>)}</select>}</div>})}</div></div>)}</div></section><section><div className="flex items-end justify-between"><div><h3 className="font-semibold">Existing assets</h3><p className="mt-1 text-xs text-[var(--anka-muted)]">Supplied context can satisfy prerequisites without adding a full upstream cycle.</p></div><button type="button" onClick={addAsset} className="rounded-lg border border-[var(--anka-line)] px-3 py-2 text-xs font-semibold">Add asset</button></div><div className="mt-3 space-y-3">{form.existingAssets.map((asset, index) => <div key={index} className="grid gap-3 rounded-xl border border-[var(--anka-line)] p-3 sm:grid-cols-[1fr_1fr_1.2fr_auto]"><select className={INPUT} value={asset.asset_kind} onChange={e => updateAsset(index, 'asset_kind', e.target.value)}><option value="brand_context">Brand context</option><option value="discovery_statement">Discovery statement</option><option value="audience_context">Audience context</option><option value="approved_content">Approved content</option><option value="approved_design">Approved design</option><option value="technical_brief">Technical brief</option><option value="campaign_brief">Campaign brief</option></select><input required placeholder="Asset name" className={INPUT} value={asset.name} onChange={e => updateAsset(index, 'name', e.target.value)} /><input type="url" placeholder="Optional link" className={INPUT} value={asset.source_url} onChange={e => updateAsset(index, 'source_url', e.target.value)} /><button type="button" onClick={() => removeAsset(index)} className="px-2 text-xs text-[var(--anka-danger)]">Remove</button></div>)}</div></section>{form.pipelineTemplateVersionId && <PipelineTemplateJourneyPreview preview={journeyPreview} loading={previewLoading} error={previewError} onPreview={onPreview} />}<button disabled={saving || !form.clientId || !form.brandId || !form.serviceIds.length || (form.pipelineTemplateVersionId && !journeyPreview)} className="w-full rounded-xl workspace-button workspace-button-primary px-4 py-3 text-sm font-semibold disabled:opacity-40">Create engagement and instantiate journey</button></form>
}

function Modal({ title, onClose, children, wide = false, busy = false }) { return <_WorkspaceDialog title={title} onClose={onClose} wide={wide} busy={busy}>{children}</_WorkspaceDialog> }
function ActionLink({ to, text }) { return <Link to={to} className="inline-flex rounded-xl border border-[var(--anka-line)] px-3 py-2 text-xs font-semibold text-[var(--anka-ink)] transition hover:border-[var(--anka-violet)] hover:text-[var(--anka-ink)]">{text} →</Link> }
function Field({ label, children }) { return <label><span className={LABEL}>{label}</span>{children}</label> }
function Metric({ label, value }) { return <div className="workspace-card p-5"><p className="text-2xl font-semibold">{value}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--anka-muted)]">{label}</p></div> }
function Panel({ title, children }) { return <section className="workspace-card p-5"><h2 className="font-semibold">{title}</h2><div className="mt-4 space-y-2">{children}</div></section> }
function Record({ title, note, to }) { const content = <><p className="text-sm font-medium">{title}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{note}</p></>; const className = 'block rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-3 transition hover:border-[var(--anka-violet)]'; return to ? <Link to={to} className={className}>{content}</Link> : <div className={className}>{content}</div> }
function Badge({ children }) { return <span className="inline-flex rounded-full bg-[var(--anka-violet-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--anka-violet)]">{children}</span> }
function Empty({ text }) { return <div className="mt-6 rounded-2xl border border-dashed border-[var(--anka-line)] py-16 text-center text-sm text-[var(--anka-muted)]">{text}</div> }

import { workRecordPath } from '../data/workItemExperience.js'
import { assignmentRows, legacyWorkEnabled, projectWorkPath } from '../config/sphereWork.js'
import ContentImportReview from '../components/ContentImportReview.jsx'
import '../components/contentConversationLayout.css'
import '../components/designWorkshopShell.css'
import DesignUnifiedWorkspace from '../components/DesignUnifiedWorkspace.jsx'
import { eligibleWorkshopEngagements, matchesWorkshopConversation } from '../data/workshopConversationList.js'
import MarketingArtifactChat from '../components/MarketingArtifactChat.jsx'
import ContentArtifactChat from '../components/ContentArtifactChat.jsx'
import ContentWorkshopActions from '../components/ContentWorkshopActions.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import DepartmentConnectors from '../components/DepartmentConnectors.jsx'
import DepartmentChat from '../components/DepartmentChat.jsx'
import ContextConversationPanel from '../components/ContextConversationPanel.jsx'
import WorkshopContextShell from '../components/WorkshopContextShell.jsx'
import WorkshopChatWorkspace from '../components/WorkshopChatWorkspace.jsx'
import WorkshopConversationList from '../components/WorkshopConversationList.jsx'
import _WorkshopTabs from '../components/WorkshopTabs.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useOrganization } from '../context/OrganizationContext.jsx'
import { delivery } from '../data/delivery.js'
import { createDepartmentAccessRepository } from '../data/departmentAccess.js'
import { TASK_TRANSITIONS } from '../data/deliveryRepository.js'
import { WORKSHOP_TABS } from '../data/workshopTabs.js'
import { supabase } from '../lib/supabase.js'
import { appendWorkshopNavigation, parseWorkshopNavigation, validateWorkshopNavigation, workspaceReturnTarget } from '../data/workshopNavigation.js'

const EMPTY_CHAT_CONTEXT = Object.freeze({ projects: [], engagements: [], services: [] })
const ALL_DEPARTMENT_ROLES = new Set(['system_owner', 'operations_admin', 'executive'])
const departmentAccess = createDepartmentAccessRepository(supabase)
const CHAT_WORKSHOP_TABS = Object.freeze([...WORKSHOP_TABS, ['chat', 'Shared Chat'], ['private', 'Private Conversations']])
const canViewDepartment = (membership, departmentId) => Boolean(
  membership && (ALL_DEPARTMENT_ROLES.has(membership.role) || membership.departmentId === departmentId)
)
const isAbortedRequest = (error, signal) => Boolean(signal?.aborted || error?.name === 'AbortError' || error?.cause?.name === 'AbortError')
const isCurrentOrganizationScope = (request, current) => Boolean(
  request?.organizationId &&
  request.organizationId === current?.organizationId &&
  request.revision === current?.revision &&
  !request.signal?.aborted
)

const DEPARTMENT_CONFIG = {
  content: {
    name: 'Content Workshop',
    surfaceLabel: 'Workshop overview',
    shortName: 'Content',
    accent: 'amber',
    accentClass: "text-[var(--anka-violet)]",
    description: 'Research, strategy, messaging, writing, editing, and publishing handoffs connected to each engagement.',
    specialists: [{ name: 'Content Studio', description: 'Authoring, requests, and publishing preparation.', path: '/sphere/content/studio' }],
  },
  design: {
    name: 'Design Workshop',
    surfaceLabel: 'Workshop overview',
    shortName: 'Design',
    accent: 'pink',
    accentClass: "text-[var(--anka-violet)]",
    description: 'Creative briefs, identity systems, concepts, production, review targets, and approved design outputs.',
    specialists: [{ name: 'Design Workshop', description: 'Direction generation, comparison, proofing, and release.', path: '/sphere/design/workshop' }, { name: 'Design Systems', description: 'Released design-system specifications and reuse.', path: '/sphere/design/systems' }],
  },
  marketing: {
    name: 'Marketing Workshop',
    surfaceLabel: 'Workshop overview',
    shortName: 'Marketing',
    accent: 'emerald',
    accentClass: "text-[var(--anka-violet)]",
    description: 'Campaign planning, channel execution, distribution, optimization, reporting, and cross-department requests.',
    specialists: [{ name: 'Marketing Studio', description: 'Campaign, reporting, planning, and optimization tools.', path: '/sphere/marketing/studio' }, { name: 'Technical SEO', description: 'Page health, inspection, and search tracking.', path: '/sphere/marketing/seo' }],
  },
  development: {
    name: 'Development',
    surfaceLabel: 'Delivery capability',
    shortName: 'Development',
    accent: 'blue',
    accentClass: "text-[var(--anka-violet)]",
    description: 'WordPress delivery, cross-engagement development queues, QA, launch readiness, maintenance, and technical handoffs.',
    specialists: [],
  },
}

const INPUT_CLASS = 'w-full rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] px-3.5 py-2.5 text-sm text-[var(--anka-ink)] focus:border-[var(--anka-focus)] focus:ring-2 focus:ring-[var(--anka-focus)]'
const LABEL_CLASS = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.13em] text-[var(--anka-muted)]'

function labelize(value) {
  return String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function dateLabel(value) {
  if (!value) return 'No date'
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(`${value}T00:00:00`))
}

function Badge({ children, tone = 'slate' }) {
  const tones = {
    slate: "bg-[var(--anka-surface-raised)] text-[var(--anka-ink)]",
    amber: "bg-[var(--anka-warning-soft)] text-[var(--anka-warning)]",
    pink: "bg-[var(--anka-violet-soft)] text-[var(--anka-violet)]",
    emerald: "bg-[var(--anka-success-soft)] text-[var(--anka-success)]",
    blue: "bg-[var(--anka-surface-raised)] text-[var(--anka-info)]",
    red: "bg-[var(--anka-danger-soft)] text-[var(--anka-danger)]",
  }
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${tones[tone] || tones.slate}`}>{children}</span>
}

function Stat({ label, value, note }) {
  return <div className="workspace-card p-4"><p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[var(--anka-muted)]">{label}</p><p className="mt-2 text-2xl font-semibold text-[var(--anka-ink)]">{value}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{note}</p></div>
}

function Empty({ title, description }) {
  return <div className="rounded-xl border border-dashed border-[var(--anka-line)] px-5 py-10 text-center"><p className="font-medium text-[var(--anka-ink)]">{title}</p><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[var(--anka-muted)]">{description}</p></div>
}

function Field({ label, children }) {
  return <label><span className={LABEL_CLASS}>{label}</span>{children}</label>
}

const initialTask = { title: '', acceptanceCriteria: '', priority: 'medium', dueDate: '' }
const initialResearch = { title: '', researchType: 'general', question: '', findings: '' }
const initialDeliverable = { title: '', deliverableType: 'general', dueDate: '' }
const initialRequest = { title: '', requestedOutput: '', receivingWorkstreamId: '', priority: 'medium', requiredBy: '' }

function withWorkshopContextMatch(entity, engagement) {
  return Boolean(entity && engagement && entity.id && entity.engagement_id === engagement.id)
}


export default function DepartmentWorkshop({ departmentId }) {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigationContext = parseWorkshopNavigation(searchParams)
  const { activeMembership, activeOrganizationId, selectionRequired, loading: organizationLoading, handleOrganizationAccessError, scopeRevision, requestSignal } = useOrganization()
  const currentScope = useRef(null)
  const workspaceReadRevision = useRef(0)
  currentScope.current = { organizationId: activeOrganizationId, revision: scopeRevision }
  const config = DEPARTMENT_CONFIG[departmentId]
  const ContextSetup = ['design', 'content', 'marketing'].includes(departmentId) ? 'details' : 'div'
  const ProjectContext = ['design', 'content', 'marketing'].includes(departmentId) ? 'details' : 'aside'
  const legacyDepartmentAllowed = canViewDepartment(activeMembership, departmentId)
  const accessKey = [user?.id, activeOrganizationId, scopeRevision, departmentId].join(':')
  const needsDepartmentLookup = Boolean(user?.id && activeOrganizationId && !legacyDepartmentAllowed && config)
  const [departmentAccessState, setDepartmentAccessState] = useState({ key: '', allowed: false })
  const departmentAllowed = legacyDepartmentAllowed || (departmentAccessState.key === accessKey && departmentAccessState.allowed)
  const departmentAccessLoading = needsDepartmentLookup && departmentAccessState.key !== accessKey
  useEffect(() => {
    if (!needsDepartmentLookup) return undefined
    let current = true
    departmentAccess.hasActiveMembership(activeOrganizationId, user.id, departmentId, { signal: requestSignal })
      .then(allowed => { if (current && !requestSignal.aborted) setDepartmentAccessState({ key: accessKey, allowed }) })
      .catch(reason => {
        if (!current || requestSignal.aborted) return
        handleOrganizationAccessError(reason)
        setDepartmentAccessState({ key: accessKey, allowed: false })
      })
    return () => { current = false }
  }, [accessKey, activeOrganizationId, departmentId, handleOrganizationAccessError, needsDepartmentLookup, requestSignal, user?.id])
  const [workspace, setWorkspace] = useState(null)
  const availableTabs = departmentId === 'development' ? WORKSHOP_TABS : CHAT_WORKSHOP_TABS
  const initialTab = navigationContext.workshopTab === 'engagement-work' ? 'tasks' : availableTabs.some(([id]) => id === navigationContext.workshopTab) ? navigationContext.workshopTab : departmentId === 'development' ? 'tasks' : 'private'
  const [activeTab, setActiveTab] = useState(initialTab)
  const [selectedWorkstreamId, setSelectedWorkstreamId] = useState('')
  const [selectedChatProjectId, setSelectedChatProjectId] = useState('')
  const [selectedChatEngagementId, setSelectedChatEngagementId] = useState(navigationContext.engagementId || '')
  const [chatSelection, setChatSelection] = useState(null)
  const pendingChatSelection = useRef(null)
  const [chatNavigationState, setChatNavigationState] = useState({ key: '', busy: false })
  const currentChatPane = useRef({ identity: '', generation: 0, key: '' })
  const [conversationListRevision, setConversationListRevision] = useState(0)
  const refreshConversationList = useCallback(() => setConversationListRevision(value => value + 1), [])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [taskForm, setTaskForm] = useState(initialTask)
  const [researchForm, setResearchForm] = useState(initialResearch)
  const [deliverableForm, setDeliverableForm] = useState(initialDeliverable)
  const [requestForm, setRequestForm] = useState(initialRequest)

  const loadWorkspace = useCallback(async () => {
    if (organizationLoading || selectionRequired || !activeOrganizationId || !departmentAllowed) return
    const requestedScope = { organizationId: activeOrganizationId, revision: scopeRevision, signal: requestSignal }
    const readRevision = ++workspaceReadRevision.current
    setLoading(true)
    setError('')
    try {
      const result = await delivery.getDepartmentWorkspace(departmentId, activeOrganizationId, { signal: requestSignal })
      if (readRevision !== workspaceReadRevision.current || !isCurrentOrganizationScope(requestedScope, currentScope.current)) return
      setWorkspace(result)
      const chat = result.chatContext || EMPTY_CHAT_CONTEXT
      const requestedChatEngagement = chat.engagements.find(row => row.id === navigationContext.engagementId)
      const requestedProjectId = navigationContext.projectId || requestedChatEngagement?.project_id
      const eligible = eligibleWorkshopEngagements(chat, activeOrganizationId, departmentId)
      setSelectedChatProjectId(current => {
        if (navigationContext.projectId || navigationContext.engagementId) return chat.projects.some(row => row.id === requestedProjectId) ? requestedProjectId : ''
        return chat.projects.some(row => row.id === current) ? current : eligible[0]?.project_id || chat.projects[0]?.id || ''
      })
      const pending = pendingChatSelection.current
      if (pending && eligible.some(row => row.id === pending.item.engagementId && row.project_id === pending.item.projectId)
        && pending.scopeKey === JSON.stringify([user?.id, activeOrganizationId, scopeRevision, departmentId, pending.item.projectId, pending.item.engagementId])) {
        setChatSelection(pending)
      }
      pendingChatSelection.current = null
      const requestedEngagement = navigationContext.engagementId
        ? result.engagements.find(engagement => engagement.id === navigationContext.engagementId)
        : null
      const requestedWorkstream = requestedEngagement
        ? result.workstreams.find(workstream => workstream.project_id === requestedEngagement.project_id)
        : navigationContext.projectId
          ? result.workstreams.find(workstream => workstream.project_id === navigationContext.projectId)
          : null
      setSelectedWorkstreamId((current) => (
        result.workstreams.some((workstream) => workstream.id === current)
          ? current
          : requestedWorkstream?.id || (navigationContext.projectId || navigationContext.engagementId ? '' : result.workstreams[0]?.id || '')
      ))
    } catch (loadError) {
      if (readRevision === workspaceReadRevision.current && !isAbortedRequest(loadError, requestSignal) && isCurrentOrganizationScope(requestedScope, currentScope.current)) {
        setWorkspace(null); setChatSelection(null); pendingChatSelection.current = null
        handleOrganizationAccessError(loadError, { membershipMismatch: loadError.membershipMismatch })
        setError(loadError.message)
      }
    } finally {
      if (readRevision === workspaceReadRevision.current && isCurrentOrganizationScope(requestedScope, currentScope.current)) setLoading(false)
    }
  }, [activeOrganizationId, departmentAllowed, departmentId, handleOrganizationAccessError, navigationContext.engagementId, navigationContext.projectId, organizationLoading, requestSignal, scopeRevision, selectionRequired, user?.id])

  useEffect(() => {
    setWorkspace(null); setActiveTab('tasks'); setSelectedWorkstreamId(''); setSelectedChatProjectId(''); setSelectedChatEngagementId(navigationContext.engagementId || ''); setLoading(true); setSaving(false); setError('')
    setChatSelection(null)
    if (initialTab !== 'tasks') setActiveTab(initialTab)
    setTaskForm(initialTask); setResearchForm(initialResearch); setDeliverableForm(initialDeliverable); setRequestForm(initialRequest)
    if (!organizationLoading && !selectionRequired && activeOrganizationId && departmentAllowed) loadWorkspace()
    else if (!organizationLoading) setLoading(false)
    return () => { workspaceReadRevision.current += 1 }
  }, [activeOrganizationId, departmentAllowed, departmentId, initialTab, loadWorkspace, navigationContext.engagementId, organizationLoading, scopeRevision, selectionRequired])

  const selectedWorkstream = workspace?.workstreams.find((workstream) => workstream.id === selectedWorkstreamId)
  const chatContext = workspace?.chatContext || EMPTY_CHAT_CONTEXT
  const selectedChatProject = chatContext.projects.find(row => row.id === selectedChatProjectId && row.organization_id === activeOrganizationId && !row.archived_at)
  const projectId = activeTab === 'chat' ? selectedChatProject?.id : selectedWorkstream?.project_id
  const projectName = (activeTab === 'chat' ? selectedChatProject?.name : selectedWorkstream?.projects?.name) || 'Project'
  const eligibleEngagements = departmentId === 'development' ? [] : eligibleWorkshopEngagements(chatContext, activeOrganizationId, departmentId)
  const chatEngagements = eligibleEngagements.filter(engagement => engagement.project_id === projectId)
  const chatEngagement = chatEngagements.find(engagement => engagement.id === selectedChatEngagementId)
  const chatScopeKey = JSON.stringify([user?.id, activeOrganizationId, scopeRevision, departmentId, projectId, chatEngagement?.id])
  const selectedConversation = chatSelection?.scopeKey === chatScopeKey && chatSelection.item?.kind === (activeTab === 'private' ? 'private' : 'engagement') && matchesWorkshopConversation(chatSelection.item, { organizationId: activeOrganizationId, actorId: user?.id, departmentId, engagement: activeTab === 'chat' ? chatEngagement : null, signal: requestSignal }) ? chatSelection.item : null
  const selectedConversationRevision = selectedConversation ? chatSelection.revision : 0
  const chatPaneIdentity = JSON.stringify([chatScopeKey, activeTab, selectedConversation?.key || '', selectedConversationRevision])
  if (currentChatPane.current.identity !== chatPaneIdentity) {
    const generation = currentChatPane.current.generation + 1
    currentChatPane.current = { identity: chatPaneIdentity, generation, key: JSON.stringify([chatPaneIdentity, generation]) }
  }
  const chatPaneKey = currentChatPane.current.key
  const reportChatNavigationBusy = useCallback(busy => {
    if (currentChatPane.current.key === chatPaneKey) setChatNavigationState({ key: chatPaneKey, busy })
  }, [chatPaneKey])
  const chatNavigationBusy = chatNavigationState.key === chatPaneKey && chatNavigationState.busy
  const [chatDraftState, setChatDraftState] = useState({ key: '', dirty: false })
  const reportChatDraftDirty = useCallback(dirty => { if (currentChatPane.current.key === chatPaneKey) setChatDraftState({ key: chatPaneKey, dirty }) }, [chatPaneKey])
  const chatDraftDirty = chatDraftState.key === chatPaneKey && chatDraftState.dirty
  const [designNavigationState, setDesignNavigationState] = useState({ key: '', busy: false })
  const currentDesignPane = useRef({ identity: '', generation: 0, key: '' })
  const designPaneIdentity = JSON.stringify([chatScopeKey, departmentId === 'design' && activeTab === 'chat'])
  if (currentDesignPane.current.identity !== designPaneIdentity) {
    const generation = currentDesignPane.current.generation + 1
    currentDesignPane.current = { identity: designPaneIdentity, generation, key: JSON.stringify([designPaneIdentity, generation]) }
  }
  const designPaneKey = currentDesignPane.current.key
  const reportDesignNavigationBusy = useCallback(busy => {
    if (currentDesignPane.current.key === designPaneKey) setDesignNavigationState({ key: designPaneKey, busy })
  }, [designPaneKey])
  const designNavigationBusy = designNavigationState.key === designPaneKey && designNavigationState.busy
  const navigationLocked = chatNavigationBusy || designNavigationBusy

  const visibleData = useMemo(() => {
    if (!workspace) return { tasks: [], workItems: [], services: [], stages: [], research: [], deliverables: [], requests: [], milestones: [] }
    if (!selectedWorkstreamId) return workspace
    const engagementIds = workspace.engagements.filter((engagement) => engagement.project_id === projectId).map((engagement) => engagement.id)
    return {
      ...workspace,
      tasks: workspace.tasks.filter((item) => item.workstream_id === selectedWorkstreamId),
      workItems: workspace.workItems.filter((item) => item.project_id === projectId && engagementIds.includes(item.engagement_id)),
      services: workspace.services.filter((item) => engagementIds.includes(item.engagement_id)),
      stages: workspace.stages.filter((item) => engagementIds.includes(item.engagement_id)),
      research: workspace.research.filter((item) => item.workstream_id === null || item.workstream_id === selectedWorkstreamId),
      deliverables: workspace.deliverables.filter((item) => item.workstream_id === selectedWorkstreamId),
      requests: workspace.requests.filter((item) => item.requesting_workstream_id === selectedWorkstreamId || item.receiving_workstream_id === selectedWorkstreamId),
      milestones: workspace.milestones.filter((item) => item.project_id === projectId),
    }
  }, [workspace, selectedWorkstreamId, projectId])

  const receivingWorkstreams = (workspace?.relatedWorkstreams || []).filter((workstream) => (
    workstream.project_id === projectId && workstream.id !== selectedWorkstreamId
  ))

  async function runMutation(action, staleIntent = '') {
    setSaving(true)
    setError('')
    try {
      await action()
      await loadWorkspace()
    } catch (mutationError) {
      if (mutationError?.status === 409 && staleIntent) {
        await loadWorkspace()
        setError(`${mutationError.message} Intended ${staleIntent} was not applied; review the refreshed task before retrying.`)
      } else setError(mutationError.message)
    } finally {
      setSaving(false)
    }
  }

  function createTask(event) {
    event.preventDefault()
    if (!legacyWorkEnabled) return
    if (!user?.id || !selectedWorkstream) return
    runMutation(async () => {
      await delivery.createTask({
        projectId,
        workstreamId: selectedWorkstreamId,
        departmentId,
        ...taskForm,
      }, user.id)
      setTaskForm(initialTask)
    })
  }

  function createResearch(event) {
    event.preventDefault()
    if (!user?.id || !selectedWorkstream) return
    runMutation(async () => {
      await delivery.createResearchRecord({
        projectId,
        workstreamId: selectedWorkstreamId,
        ...researchForm,
      }, user.id)
      setResearchForm(initialResearch)
    })
  }

  function createDeliverable(event) {
    event.preventDefault()
    if (!user?.id || !selectedWorkstream) return
    runMutation(async () => {
      await delivery.createDeliverable({
        projectId,
        workstreamId: selectedWorkstreamId,
        ...deliverableForm,
      }, user.id)
      setDeliverableForm(initialDeliverable)
    })
  }

  function createRequest(event) {
    event.preventDefault()
    if (!user?.id || !selectedWorkstream) return
    runMutation(async () => {
      await delivery.createInternalRequest({
        projectId,
        requestingWorkstreamId: selectedWorkstreamId,
        ...requestForm,
      }, user.id)
      setRequestForm(initialRequest)
    })
  }

  if (!config) return null

  if (organizationLoading || departmentAccessLoading || loading) {
    return <div role="status" className="flex h-full items-center justify-center gap-3 bg-[var(--anka-canvas)]"><div aria-hidden="true" className="h-9 w-9 animate-spin rounded-full border-2 border-[var(--anka-line)] border-t-[var(--anka-violet)]" />Loading {config.shortName} workspace and accessible projects...</div>
  }

  if (!departmentAllowed) return <div className="flex h-full items-center justify-center bg-[var(--anka-canvas)] p-6 text-center"><div><h1 className="workspace-title">Department workspace unavailable</h1><p className="mt-2 text-sm text-[var(--anka-muted)]">Your active team membership does not include this department.</p></div></div>

  if (!workspace) return (
    <div className="flex h-full items-center justify-center bg-[var(--anka-canvas)] p-6 text-center text-[var(--anka-ink)]">
      <section role="alert">
        <h1 className="workspace-title">Department workspace unavailable</h1>
        <p className="mt-2 text-sm text-[var(--anka-muted)]">{error || 'The department workspace could not be loaded.'}</p>
        <button type="button" onClick={loadWorkspace} className="mt-4 rounded-xl bg-[var(--anka-violet)] px-4 py-2 text-sm font-semibold text-[var(--anka-on-violet)]">Try again</button>
      </section>
    </div>
  )

  const projectTaskOverdue = workspace.tasks.filter((task) => task.due_date && !['done', 'cancelled'].includes(task.status) && new Date(task.due_date) < new Date()).length
  const workItemOverdue = workspace.workItems.filter((item) => item.due_date && item.status !== 'done' && new Date(item.due_date) < new Date()).length
  const incoming = workspace.requests.filter((request) => workspace.workstreams.some((workstream) => workstream.id === request.receiving_workstream_id) && !['completed', 'declined', 'withdrawn'].includes(request.status)).length
  const scopeProjects = departmentId === 'development'
    ? workspace.workstreams.map(row => ({ ...row.projects, id: row.project_id })) : chatContext.projects
  const linkedProject = navigationContext.projectId
    ? scopeProjects.find(item => item.id === navigationContext.projectId)
    : scopeProjects.find(item => item.id === projectId)
  const scopeEngagements = departmentId === 'development' ? workspace.engagements : chatContext.engagements
  const linkedEngagement = scopeEngagements.find(item => item.project_id === linkedProject?.id
    && (!navigationContext.engagementId || item.id === navigationContext.engagementId))
  const linkedService = navigationContext.activeServiceId
    ? (departmentId === 'development' ? workspace.services : chatContext.services).find(item => item.id === navigationContext.activeServiceId)
    : null
  const linkedStage = navigationContext.stageId
    ? workspace.stages.find(item => item.id === navigationContext.stageId)
    : null
  const linkedRecordRow = navigationContext.workRecord?.kind === 'project_task'
    ? workspace.tasks.find(item => item.id === navigationContext.workRecord.id)
    : navigationContext.workRecord?.kind === 'engagement_work_item'
      ? workspace.workItems.find(item => item.id === navigationContext.workRecord.id)
      : null
  const resolvedWorkRecord = linkedRecordRow ? {
    kind: navigationContext.workRecord.kind,
    id: linkedRecordRow.id,
    organizationId: linkedRecordRow.organization_id,
    projectId: linkedRecordRow.project_id,
    engagementId: linkedRecordRow.engagement_id,
  } : null
  const canonicalScope = {
    status: 'ready',
    activeOrganizationId,
    organizationId: linkedProject?.organization_id || linkedEngagement?.organization_id || activeOrganizationId,
    clientId: linkedProject?.client_id || '',
    projectId: linkedProject?.id || '',
    engagementId: linkedEngagement?.id || '',
    brandId: linkedEngagement?.brand_id || '',
    activeServiceId: withWorkshopContextMatch(linkedService, linkedEngagement) ? linkedService.id : '',
    stageId: withWorkshopContextMatch(linkedStage, linkedEngagement) ? linkedStage.id : '',
    workRecord: resolvedWorkRecord,
    permissions: { viewDepartment: departmentAllowed },
    allowedActions: [],
  }
  const contextValidation = validateWorkshopNavigation(navigationContext, error
    ? { status: 'error', error: new Error(error), lastGoodScope: canonicalScope }
    : canonicalScope)
  const sameOrganization = !navigationContext.organizationId || navigationContext.organizationId === activeOrganizationId
  const returnTarget = workspaceReturnTarget(
    contextValidation.context ? contextValidation : {},
    { fallbackProjectId: sameOrganization ? linkedProject?.id : '' },
  )

  const designConversation = ['design', 'content', 'marketing'].includes(departmentId) && ['private', 'chat'].includes(activeTab)
  return (
    <div data-design-conversation={designConversation || undefined} className={['design', 'content', 'marketing'].includes(departmentId) ? 'design-workshop-surface h-full overflow-y-auto' : "h-full overflow-y-auto bg-[var(--anka-canvas)] text-[var(--anka-ink)]"}>
      <div className="workspace-container workspace-page">
        <div className="workshop-page-heading flex flex-wrap items-start justify-between gap-5">
          <div>
            {!designConversation && <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${config.accentClass}`}>{config.surfaceLabel}</p>}
            <h1 className="workspace-title">{config.name}</h1>
            {!designConversation && <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--anka-muted)]">{config.description}</p>}
          </div>
          <Link to="/sphere/engagements" className="rounded-xl border border-[var(--anka-line)] px-4 py-2.5 text-sm font-semibold text-[var(--anka-ink)] hover:border-[var(--anka-violet)] hover:text-[var(--anka-ink)]">Engagements</Link>
        </div>

        {error && <div className="mt-5 rounded-xl border border-[var(--anka-danger)] bg-[var(--anka-danger-soft)] px-4 py-3 text-sm text-[var(--anka-danger)]">{error}</div>}
        <WorkshopContextShell compact={designConversation} navigation={navigationContext} validation={contextValidation} returnTarget={returnTarget} projectName={linkedProject?.name}>

        {(departmentId === 'development' || !['private', 'chat'].includes(activeTab)) && <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
          <Stat label="Active workstreams" value={workspace.workstreams.length} note="Across current engagements" />
          <Stat label="Open assignments" value={workspace.tasks.filter(task => !['done', 'cancelled'].includes(task.status)).length + workspace.workItems.filter(item => item.status !== 'done').length} note={`${projectTaskOverdue + workItemOverdue} overdue`} />
          <Stat label="Service commitments" value={workspace.services.length} note="Planned and active scope" />
          <Stat label="Active stages" value={workspace.stages.filter((stage) => !['completed', 'cancelled'].includes(stage.status)).length} note="Accountable journey stages" />
          <Stat label="Incoming requests" value={incoming} note="Cross-department handoffs" />
        </div>}

        {departmentId === 'development' ? <_WorkshopTabs departmentId={departmentId} activeTab={activeTab} onChange={setActiveTab} tabs={availableTabs} /> : (
          <nav aria-label="Workshop sections" className="workshop-section-nav mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--anka-line)] p-3">
            <button type="button" aria-pressed={['private', 'chat'].includes(activeTab)} disabled={navigationLocked} onClick={() => { if (navigationLocked) return; if (!['private', 'chat'].includes(activeTab)) setActiveTab('private') }} className="rounded-lg border border-[var(--anka-violet)] px-3 py-2 text-sm text-[var(--anka-violet)]">Chat</button>
            <button type="button" aria-pressed={!['private', 'chat', 'deliverables'].includes(activeTab)} disabled={navigationLocked} onClick={() => { if (!navigationLocked) setActiveTab('tasks') }} className="rounded-lg border border-[var(--anka-line)] px-3 py-2 text-sm">Work</button>
            <button type="button" aria-pressed={activeTab === 'deliverables'} disabled={navigationLocked} onClick={() => { if (!navigationLocked) setActiveTab('deliverables') }} className="rounded-lg border border-[var(--anka-line)] px-3 py-2 text-sm">Library</button>
            <Link aria-disabled={navigationLocked} onClick={event => { if (navigationLocked) event.preventDefault() }} to={`/sphere/my-work?tab=review&workshopReturn=${encodeURIComponent(appendWorkshopNavigation(`/sphere/${departmentId}`, { organizationId: activeOrganizationId, projectId, engagementId: chatEngagement?.id, workshopTab: activeTab }))}`} className="rounded-lg border border-[var(--anka-line)] px-3 py-2 text-sm">Reviews</Link>
          </nav>
        )}

        {departmentId !== 'development' && !['private', 'chat', 'deliverables'].includes(activeTab) && <label className="mt-3 block text-sm">Work queue and tools
          <select disabled={navigationLocked} aria-label="Work queue and tools" className={INPUT_CLASS} value={activeTab} onChange={event => { if (!navigationLocked) setActiveTab(event.target.value) }}>
            {WORKSHOP_TABS.filter(([id]) => id !== 'deliverables').map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>}

        <div id={`${departmentId}-${activeTab}-panel`} role={departmentId === 'development' ? 'tabpanel' : 'region'} aria-label={departmentId === 'development' ? undefined : 'Workshop workspace'} aria-labelledby={departmentId === 'development' ? `${departmentId}-${activeTab}-tab` : undefined}>
        {['private', 'chat'].includes(activeTab) ? <WorkshopChatWorkspace key={JSON.stringify([chatScopeKey, activeTab])} compactChat={['design', 'content', 'marketing'].includes(departmentId) || ['content', 'marketing'].includes(departmentId) && activeTab === 'chat'} presentation={['design', 'content', 'marketing'].includes(departmentId) ? departmentId : undefined} mode={activeTab} draftDirty={['content', 'design', 'marketing'].includes(departmentId) ? chatDraftDirty : undefined} navigationBusy={navigationLocked} onModeChange={mode => { if (navigationLocked) return; setChatSelection(null); setActiveTab(mode) }} departmentName={config.shortName} projectName={projectName} engagementName={chatEngagement?.name}
          onConversationSelect={item => {
            if (navigationLocked || currentChatPane.current.key !== chatPaneKey) return
            if (activeTab === 'private' ? item?.kind !== 'private' : item?.kind !== 'engagement' || item.projectId !== chatEngagement?.project_id || item.engagementId !== chatEngagement?.id) return
            const target = eligibleEngagements.find(row => row.id === item.engagementId && row.project_id === item.projectId)
            if (!matchesWorkshopConversation(item, { organizationId: activeOrganizationId, actorId: user?.id, departmentId, engagement: target, signal: requestSignal })) return
            const workstream = item.kind === 'engagement' && workspace.workstreams.find(row => row.project_id === target.project_id)
            const nextScope = item.kind === 'engagement' ? JSON.stringify([user?.id, activeOrganizationId, scopeRevision, departmentId, target.project_id, target.id]) : chatScopeKey
            if (item.kind === 'engagement') {
              if (navigationContext.projectId !== target.project_id || navigationContext.engagementId !== target.id || navigationContext.workshopTab !== 'chat') {
                setLoading(true)
                pendingChatSelection.current = { scopeKey: nextScope, item, revision: (chatSelection?.revision || 0) + 1 }
              }
              setSelectedChatProjectId(target.project_id); setSelectedChatEngagementId(target.id)
              if (workstream) setSelectedWorkstreamId(workstream.id)
              setSearchParams({ ctxOrg: activeOrganizationId, ctxProject: target.project_id, ctxEngagement: target.id, ctxWorkshopTab: 'chat' })
            }
            setChatSelection(current => ({ scopeKey: nextScope, item, revision: (current?.revision || 0) + 1 }))
            setActiveTab(item.kind === 'private' ? 'private' : 'chat')
          }}
          conversationList={onOpen => <WorkshopConversationList selectedContext={activeTab === 'private' ? { kind: 'private' } : { kind: 'engagement', projectId: selectedChatProject?.id, engagementId: chatEngagement?.id }} simplifiedHistory={['design', 'content', 'marketing'].includes(departmentId)} activeEngagementId={activeTab === 'chat' ? chatEngagement?.id : undefined} compact={['content', 'design', 'marketing'].includes(departmentId)} navigationBusy={navigationLocked} organizationId={activeOrganizationId} actorId={user?.id} scopeRevision={scopeRevision} departmentId={departmentId} engagements={eligibleEngagements} projects={chatContext.projects} signal={requestSignal} onOpen={onOpen} refreshKey={conversationListRevision} />}>
        {activeTab === 'private' ? (
          <div className={designConversation ? "design-private-chat-content" : "mt-6 space-y-3"}>
            {!['content', 'design', 'marketing'].includes(departmentId) && <p className="text-sm text-[var(--anka-muted)]">Explore privately with your {config.shortName} specialist. Selecting project chat opens separate engagement conversations; it does not share or move these messages. Use specialist tools for governed project outputs.</p>}
            {departmentId === 'design' ? <DesignUnifiedWorkspace key={JSON.stringify([designPaneKey,selectedConversationRevision])} onNavigationBusyChange={reportDesignNavigationBusy}>{bridge => <ContextConversationPanel designWorkspace={bridge} key={selectedConversationRevision} directSend={['content', 'design', 'marketing'].includes(departmentId)} contextKind="department_private" departmentId={departmentId} label={`${config.shortName} private conversations`} workshopLayout hideConversationList initialConversation={selectedConversation?.kind === 'private' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} />}</DesignUnifiedWorkspace> : <ContextConversationPanel conversationLayout={['content', 'marketing'].includes(departmentId)} key={selectedConversationRevision} directSend={['content', 'design', 'marketing'].includes(departmentId)} contextKind="department_private" departmentId={departmentId} label={`${config.shortName} private conversations`} workshopLayout hideConversationList initialConversation={selectedConversation?.kind === 'private' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} />}
            {['content', 'marketing'].includes(departmentId) && <details className="design-private-video-guide rounded-xl border border-[var(--anka-line)] px-3 py-2 text-sm">
              <summary>{config.shortName} draft tools · how to open</summary>
              <p>Use the Conversation context selector above: choose Project / engagement, then confirm Switch context after saving unsaved text. Choose an eligible client engagement with an active or planned {config.shortName} service. This opens a separate history; it does not share or move this private conversation.</p>
              <p>Available draft types come from that engagement’s existing {config.shortName} tools and your access. Previewing a proposal does not create an official record; use the existing explicit review and confirmation controls.</p>
              {departmentId === 'marketing' && <p>Campaign brief suggestions are applied selectively in the governed editor, not confirmed as an official draft from chat.</p>}
              <p>Private exploration remains text conversation here. Project draft tools are not enabled in this private context. Model approval, provider disclosure, scope-specific sharing confirmation and spend checks still apply.</p>
            </details>}
          </div>
        ) : (
          <section className="space-y-5" aria-label={`${config.shortName} engagement conversations`}>
            <ContextSetup open={['design', 'content', 'marketing'].includes(departmentId) && !chatEngagement ? true : undefined} className={['design', 'content', 'marketing'].includes(departmentId) ? 'design-engagement-selector' : 'workspace-card p-5'}>
              {['design', 'content', 'marketing'].includes(departmentId) && <summary>Project context · {chatEngagement?.name || 'Choose an engagement'}</summary>}
              <h2 className="text-lg font-semibold">Engagement context</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--anka-muted)]">Choose a client engagement with an active or planned {config.shortName} service. Conversations stay attached to that exact engagement; an administrator-approved model connection is required before sending.</p>
              <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.13em] text-[var(--anka-muted)]">Project
                <select aria-label="Workshop project" className={`${INPUT_CLASS} mt-2 normal-case tracking-normal`} disabled={navigationLocked || chatDraftDirty || !chatContext.projects.length} value={selectedChatProject?.id || ''} onChange={event => {
                  if (navigationLocked || chatDraftDirty) return
                  const target = chatContext.projects.find(row => row.id === event.target.value)
                  if (!target || target.id === selectedChatProject?.id) return
                  setLoading(true)
                  setChatSelection(null); setSelectedChatProjectId(target.id); setSelectedChatEngagementId('')
                  setSearchParams({ ctxOrg: activeOrganizationId, ctxProject: target.id, ctxWorkshopTab: 'chat' })
                }}>
                  <option value="">{chatContext.projects.length ? 'Choose a project' : 'No accessible projects'}</option>
                  {chatContext.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
              {chatEngagements.length > 0 ? <label className="mt-4 block text-xs font-semibold uppercase tracking-[0.13em] text-[var(--anka-muted)]">Client engagement
                <select className={`${INPUT_CLASS} mt-2 normal-case tracking-normal`} aria-label="Workshop engagement" disabled={navigationLocked || chatDraftDirty} value={chatEngagement?.id || ''} onChange={event => {
                  if (navigationLocked || chatDraftDirty) return
                  const target = chatEngagements.find(row => row.id === event.target.value)
                  if ((target?.id || '') === selectedChatEngagementId) return
                  setLoading(true)
                  setChatSelection(null); setSelectedChatEngagementId(target?.id || '')
                  setSearchParams({ ctxOrg: activeOrganizationId, ctxProject: selectedChatProject.id, ...(target ? { ctxEngagement: target.id } : {}), ctxWorkshopTab: 'chat' })
                }}>
                  <option value="">Choose an engagement</option>
                  {chatEngagements.map(engagement => <option key={engagement.id} value={engagement.id}>{engagement.name}</option>)}
                </select>
              </label> : <p className="mt-4 text-sm text-[var(--anka-warning)]">{!chatContext.projects.length ? 'No accessible projects are available in this organization. Open Projects to review access or create a governed draft.' : !selectedChatProject ? 'Choose a project to see its engagement context.' : !chatContext.engagements.some(row => row.project_id === selectedChatProject.id) ? 'This project has no accessible client engagement. Internal Work and project-only conversations remain in the project workspace.' : `No eligible engagement: this project has no active or planned ${config.shortName} service. Review its service scope; paused, completed and cancelled services do not enable Workshop chat.`}</p>}
              {chatDraftDirty && <p role="status" className="mt-3 text-sm">Save or clear the current draft before choosing another project or engagement.</p>}
              <div className="mt-3 flex flex-wrap gap-4 text-sm">
                <Link to="/sphere/portfolio" aria-disabled={navigationLocked} onClick={event => { if (navigationLocked) event.preventDefault() }} className="text-[var(--anka-violet)]">Open Projects</Link>
                {selectedChatProject && <Link to={`/sphere/workspace/projects/${encodeURIComponent(selectedChatProject.id)}?tab=services`} aria-disabled={navigationLocked} onClick={event => { if (navigationLocked) event.preventDefault() }} className="text-[var(--anka-violet)]">Review project services</Link>}
              </div>
              {chatEngagement && !chatContext.services.some(row => row.engagement_id === chatEngagement.id && row.status === 'active') && <p role="status" className="mt-3 text-sm text-[var(--anka-muted)]">This service is planned. Sending requires an active department service and the existing access, model and spend approvals.</p>}
            </ContextSetup>
            {departmentId === 'content' && selectedChatProject && !loading && !error && <details className="workspace-card p-4"><summary>Import content for review</summary><ContentImportReview key={[activeOrganizationId,selectedChatProject.id,chatEngagement?.id].join(':')} org={activeOrganizationId} project={selectedChatProject.id} engagement={chatEngagement?.id}/></details>}
            {chatEngagement && <div className={['content', 'marketing', 'design'].includes(departmentId) ? 'space-y-4' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(260px,0.8fr)]'}>
              <div className="min-w-0">{departmentId === 'content' ? <ContentArtifactChat conversationLayout sideEditor presentation="workbench" key={selectedConversationRevision} projectId={projectId} engagement={chatEngagement} presentationLabel="Engagement conversations" hideConversationList initialConversation={selectedConversation?.kind === 'engagement' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} /> : departmentId === 'marketing' ? <MarketingArtifactChat conversationLayout presentation="workbench" key={selectedConversationRevision} projectId={projectId} engagement={chatEngagement} activeServiceId={contextValidation.context?.activeServiceId || undefined} presentationLabel="Engagement conversations" hideConversationList initialConversation={selectedConversation?.kind === 'engagement' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} /> : departmentId === 'design' ? <DesignUnifiedWorkspace key={JSON.stringify([designPaneKey,selectedConversationRevision])} engagement={chatEngagement} onNavigationBusyChange={reportDesignNavigationBusy}>{bridge => <DepartmentChat designWorkspace={bridge} key={selectedConversationRevision} presentation={departmentId === 'design' ? 'workbench' : undefined} departmentId={departmentId} engagement={chatEngagement} allowArtifactDraft={false} externalNavigationBusy={designNavigationBusy} presentationLabel="Engagement conversations" hideConversationList initialConversation={selectedConversation?.kind === 'engagement' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} />}</DesignUnifiedWorkspace> : <DepartmentChat key={selectedConversationRevision} presentation={departmentId === 'design' ? 'workbench' : undefined} departmentId={departmentId} engagement={chatEngagement} allowArtifactDraft={false} externalNavigationBusy={designNavigationBusy} presentationLabel="Engagement conversations" hideConversationList initialConversation={selectedConversation?.kind === 'engagement' ? selectedConversation.row : null} onConversationListChange={refreshConversationList} onNavigationBusyChange={reportChatNavigationBusy} onDraftDirtyChange={reportChatDraftDirty} />}</div>
              <details className="rounded-xl border border-[var(--anka-line)] p-3"><summary>Work editor & preview</summary>

              {departmentId === 'content' && <ContentWorkshopActions key={chatScopeKey} organizationId={activeOrganizationId} projectId={projectId} engagement={chatEngagement} services={chatContext.services} unavailable={Boolean(error) || loading || requestSignal?.aborted} busy={chatNavigationBusy} />}
              <ProjectContext aria-label="Selected project context" className="design-project-reference space-y-4 rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-4 text-sm">
                {['design', 'content', 'marketing'].includes(departmentId) && <summary>Project references & review</summary>}
                <h2 className="font-semibold">{projectName}</h2>
                <p className="text-[var(--anka-muted)]">{chatEngagement.name} · {config.shortName}</p>
                <Link className="block text-[var(--anka-violet)]" to={`/sphere/workspace/projects/${encodeURIComponent(projectId)}?tab=overview`}>Project brief & context</Link>
                <Link className="block text-[var(--anka-violet)]" to={`/sphere/workspace/projects/${encodeURIComponent(projectId)}?tab=outputs`}>Assets, outputs & review evidence</Link>
                <p className="text-xs leading-5 text-[var(--anka-muted)]">Select exact references and supported private attachments in this conversation. Output previews stay drafts until the existing governed action is completed; switching context does not publish private exploration.</p>
              </ProjectContext>
              </details>
            </div>}
          </section>
        )}
        </WorkshopChatWorkspace> : activeTab === 'connectors' ? (
          <div className="mt-6"><DepartmentConnectors departmentId={departmentId} departmentName={config.shortName} /></div>
        ) : activeTab === 'specialists' ? (
          <div className="mt-6"><SpecialistQueues config={config} navigationContext={navigationContext.status === 'empty' ? navigationContext : contextValidation.context} /></div>
        ) : workspace.workstreams.length === 0 ? (
          <div className="mt-7"><Empty title={`No active ${config.shortName} workstreams`} description="No operational workstream is available for these work queues. Project chat uses accessible projects and their eligible department services independently. Open Chat for project conversations or Projects to review setup." /></div>
        ) : (
          <>
            <div className="mt-7 workspace-card p-4">
              <label className="grid gap-2 md:grid-cols-[190px_1fr] md:items-center">
                <span className="text-xs font-semibold uppercase tracking-[0.13em] text-[var(--anka-muted)]">Current workstream</span>
                <select className={INPUT_CLASS} value={selectedWorkstreamId} onChange={(event) => setSelectedWorkstreamId(event.target.value)}>
                  {workspace.workstreams.map((workstream) => <option key={workstream.id} value={workstream.id}>{workstream.projects?.name || workstream.name} · {workstream.name}</option>)}
                </select>
              </label>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--anka-muted)]">
                <Badge tone={config.accent}>{config.shortName}</Badge>
                <span>{projectName}</span>
                <span>·</span>
                <span>{labelize(selectedWorkstream?.projects?.engagement_type)}</span>
                <span>·</span>
                <span>Due {dateLabel(selectedWorkstream?.projects?.due_date)}</span>
              </div>
            </div>

            <div className="mt-6 grid gap-5 xl:grid-cols-[1fr_350px]">
              <WorkspaceList activeTab={activeTab} data={visibleData} workspace={workspace} selectedWorkstreamId={selectedWorkstreamId} onTransition={(task, status) => runMutation(() => delivery.transitionTask(task.id, status, task.completion_evidence || '', task.row_version, activeOrganizationId), `Project Task status ${labelize(status)}`)} saving={saving} />
              <ActionPanel projectId={projectId} activeTab={activeTab} saving={saving} taskForm={taskForm} setTaskForm={setTaskForm} researchForm={researchForm} setResearchForm={setResearchForm} deliverableForm={deliverableForm} setDeliverableForm={setDeliverableForm} requestForm={requestForm} setRequestForm={setRequestForm} receivingWorkstreams={receivingWorkstreams} onCreateTask={createTask} onCreateResearch={createResearch} onCreateDeliverable={createDeliverable} onCreateRequest={createRequest} />
            </div>
          </>
        )}
        </div>
        </WorkshopContextShell>
      </div>
    </div>
  )
}

function WorkspaceList({ activeTab, data, workspace, selectedWorkstreamId, onTransition, saving }) {
  const projectNames = new Map(workspace.workstreams.map((workstream) => [workstream.project_id, workstream.projects?.name || 'Project']))
  const workstreamNames = new Map(workspace.relatedWorkstreams.map((workstream) => [workstream.id, workstream.name]))

  if (activeTab === 'tasks' && !legacyWorkEnabled) {
    const rows = assignmentRows(data.tasks, data.workItems)
    return <ListSection title="Project work" description="Open an assignment for details." emptyTitle="No assignments in this workstream">
      {rows.map(({kind,item}) => <Record key={kind+':'+item.id} title={<Link to={workRecordPath(kind,item.id)}>{item.title}</Link>}
        meta={item.due_date ? 'Due '+dateLabel(item.due_date) : 'No deadline'} badge={item.status}>{item.description}</Record>)}
    </ListSection>
  }
  if (activeTab === 'tasks') {
      return <section className="workspace-card p-5"><Header title="Project Tasks" description="Canonical project-level tasks owned by this department workstream." />{data.tasks.length === 0 ? <Empty title="No Project Tasks in this workstream" description="Add the first task using the action panel." /> : <div className="space-y-3">{data.tasks.map((task) => <div key={task.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium text-[var(--anka-ink)]">{task.title}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{projectNames.get(task.project_id)} · Due {dateLabel(task.due_date)}</p></div><Badge tone={task.status === 'blocked' ? 'red' : task.status === 'done' ? 'emerald' : 'blue'}>{labelize(task.status)}</Badge></div>{task.acceptance_criteria && <p className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">Acceptance: {task.acceptance_criteria}</p>}<div className="mt-4 flex flex-wrap gap-2">{(TASK_TRANSITIONS[task.status] || []).map((status) => <button disabled={saving} type="button" key={status} onClick={() => onTransition(task, status)} className="rounded-lg border border-[var(--anka-line)] px-2.5 py-1.5 text-xs text-[var(--anka-ink)] hover:border-[var(--anka-violet)] hover:text-[var(--anka-ink)] disabled:opacity-50">Move to {labelize(status)}</button>)}</div></div>)}</div>}</section>
  }

  if (activeTab === 'engagement-work') return <ListSection title="Engagement Work Items" description="Engagement-level commitments remain separate from Project Tasks and are managed in their owning engagement." emptyTitle="No Engagement Work Items">{data.workItems.map((item) => <Record key={item.id} title={item.title} meta={`${item.engagements?.name || 'Engagement'} · Due ${dateLabel(item.due_date)}`} badge={item.status}><p>{item.description || 'No description provided.'}</p></Record>)}</ListSection>

  if (activeTab === 'services') return <section className="space-y-5"><ListSection title="Service commitments" description="Existing services whose catalogue ownership belongs to this department." emptyTitle="No service commitments">{data.services.map((item) => <Record key={item.id} title={item.service_catalog?.name || 'Service'} meta={`Target ${dateLabel(item.target_date)}`} badge={item.status}><p>{item.service_catalog?.slug || 'Canonical service'}</p></Record>)}</ListSection><ListSection title="Accountable stages" description="Existing engagement stages assigned to this department." emptyTitle="No accountable stages">{data.stages.map((item) => <Record key={item.id} title={item.name} meta={`${labelize(item.stage_kind)} · Position ${item.position + 1}`} badge={item.status}><p>Journey stage for the selected engagement.</p></Record>)}</ListSection></section>

  if (activeTab === 'research') {
    return <ListSection title="Research" description="Shared project evidence and department-specific research." emptyTitle="No research records">{data.research.map((item) => <Record key={item.id} title={item.title} meta={`${labelize(item.research_type)} · ${item.workstream_id ? 'Department-owned' : 'Shared project research'}`} badge={item.status}><p>{item.findings || item.question || 'Research record created; findings pending.'}</p></Record>)}</ListSection>
  }

  if (activeTab === 'deliverables') {
    return <ListSection title="Deliverables" description="Outputs owned by this workstream; all remain internal until the quality flow releases an exact version." emptyTitle="No deliverables">{data.deliverables.map((item) => <Record key={item.id} title={item.title} meta={`${labelize(item.deliverable_type)} · Due ${dateLabel(item.due_date)}`} badge={item.status}><p>{item.deliverable_versions?.length || 0} versions recorded</p></Record>)}</ListSection>
  }

  if (activeTab === 'requests') {
    return <ListSection title="Requests & handoffs" description="Incoming and outgoing work contracts for this workstream." emptyTitle="No requests">{data.requests.map((item) => { const incoming = item.receiving_workstream_id === selectedWorkstreamId; return <Record key={item.id} title={item.title} meta={`${incoming ? 'Incoming from' : 'Outgoing to'} ${workstreamNames.get(incoming ? item.requesting_workstream_id : item.receiving_workstream_id) || 'another workstream'}`} badge={item.status}><p>{item.requested_output}</p></Record> })}</ListSection>
  }

  return <ListSection title="Project milestones" description="Shared engagement checkpoints relevant to this department's active project." emptyTitle="No milestones">{data.milestones.map((item) => <Record key={item.id} title={item.name} meta={`${projectNames.get(item.project_id)} · ${dateLabel(item.target_date)}`} badge={item.status}><p>{item.description || 'No milestone description.'}</p></Record>)}</ListSection>
}

function Header({ title, description }) {
  return <div className="mb-5"><h2 className="font-semibold text-[var(--anka-ink)]">{title}</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">{description}</p></div>
}

function ListSection({ title, description, emptyTitle, children }) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children)
  return <section className="workspace-card p-5"><Header title={title} description={description} />{hasChildren ? <div className="space-y-3">{children}</div> : <Empty title={emptyTitle} description="Create the first record from the action panel or the project workspace." />}</section>
}

function Record({ title, meta, badge, children }) {
  return <div className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-medium text-[var(--anka-ink)]">{title}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{meta}</p></div><Badge>{labelize(badge)}</Badge></div><div className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">{children}</div></div>
}

function ActionPanel(props) {
  const { activeTab, saving } = props
  if (activeTab === 'milestones') return <section className="workspace-card p-5"><Header title="Engagement-level control" description="Milestones span departments. Manage them from the engagement workspace to keep one accountable journey." /><Link to="/sphere/engagements" className="block rounded-xl bg-[var(--anka-violet)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--anka-on-violet)] hover:bg-[var(--anka-violet)]">Open engagement workspace</Link></section>
  if (activeTab === 'engagement-work' || activeTab === 'services') return <section className="workspace-card p-5"><Header title="Existing authority retained" description="This coordination view is read-only for engagement services, stages, and Work Items. Use the owning engagement or specialist workspace for supported actions." /><Link to="/sphere/engagements" className="block rounded-xl bg-[var(--anka-violet)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--anka-on-violet)] hover:bg-[var(--anka-violet)]">Open engagement workspace</Link></section>
  if (activeTab === 'tasks' && !legacyWorkEnabled) return <section className="workspace-card p-5">
    <Link className="workspace-button" to={projectWorkPath(props.projectId)}>Manage project work</Link>
  </section>
  if (activeTab === 'tasks') return <FormShell title="Add task" description="Creates internal department work." onSubmit={props.onCreateTask} saving={saving}><Field label="Task title"><input required className={INPUT_CLASS} value={props.taskForm.title} onChange={(event) => props.setTaskForm({ ...props.taskForm, title: event.target.value })} /></Field><Field label="Acceptance criteria"><textarea className={`${INPUT_CLASS} min-h-24`} value={props.taskForm.acceptanceCriteria} onChange={(event) => props.setTaskForm({ ...props.taskForm, acceptanceCriteria: event.target.value })} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Priority"><select className={INPUT_CLASS} value={props.taskForm.priority} onChange={(event) => props.setTaskForm({ ...props.taskForm, priority: event.target.value })}><option>low</option><option>medium</option><option>high</option><option>urgent</option></select></Field><Field label="Due"><input type="date" className={INPUT_CLASS} value={props.taskForm.dueDate} onChange={(event) => props.setTaskForm({ ...props.taskForm, dueDate: event.target.value })} /></Field></div></FormShell>
  if (activeTab === 'research') return <FormShell title="Add research" description="Evidence remains shared with the project." onSubmit={props.onCreateResearch} saving={saving}><Field label="Title"><input required className={INPUT_CLASS} value={props.researchForm.title} onChange={(event) => props.setResearchForm({ ...props.researchForm, title: event.target.value })} /></Field><Field label="Type"><select className={INPUT_CLASS} value={props.researchForm.researchType} onChange={(event) => props.setResearchForm({ ...props.researchForm, researchType: event.target.value })}><option>general</option><option>market</option><option>competitor</option><option>audience</option><option>keyword</option><option>visual</option><option>technical</option></select></Field><Field label="Question"><textarea className={`${INPUT_CLASS} min-h-20`} value={props.researchForm.question} onChange={(event) => props.setResearchForm({ ...props.researchForm, question: event.target.value })} /></Field><Field label="Findings"><textarea className={`${INPUT_CLASS} min-h-24`} value={props.researchForm.findings} onChange={(event) => props.setResearchForm({ ...props.researchForm, findings: event.target.value })} /></Field></FormShell>
  if (activeTab === 'deliverables') return <FormShell title="Add deliverable" description="Creates the output identity; version review comes next." onSubmit={props.onCreateDeliverable} saving={saving}><Field label="Title"><input required className={INPUT_CLASS} value={props.deliverableForm.title} onChange={(event) => props.setDeliverableForm({ ...props.deliverableForm, title: event.target.value })} /></Field><Field label="Type"><input className={INPUT_CLASS} value={props.deliverableForm.deliverableType} onChange={(event) => props.setDeliverableForm({ ...props.deliverableForm, deliverableType: event.target.value })} /></Field><Field label="Due"><input type="date" className={INPUT_CLASS} value={props.deliverableForm.dueDate} onChange={(event) => props.setDeliverableForm({ ...props.deliverableForm, dueDate: event.target.value })} /></Field></FormShell>
  return <FormShell title="Create request" description="Send a structured output request to another workstream." onSubmit={props.onCreateRequest} saving={saving}><Field label="Title"><input required className={INPUT_CLASS} value={props.requestForm.title} onChange={(event) => props.setRequestForm({ ...props.requestForm, title: event.target.value })} /></Field><Field label="Receiving workstream"><select required className={INPUT_CLASS} value={props.requestForm.receivingWorkstreamId} onChange={(event) => props.setRequestForm({ ...props.requestForm, receivingWorkstreamId: event.target.value })}><option value="">Select receiving team</option>{props.receivingWorkstreams.map((workstream) => <option key={workstream.id} value={workstream.id}>{workstream.name}</option>)}</select></Field><Field label="Requested output"><textarea required className={`${INPUT_CLASS} min-h-24`} value={props.requestForm.requestedOutput} onChange={(event) => props.setRequestForm({ ...props.requestForm, requestedOutput: event.target.value })} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Priority"><select className={INPUT_CLASS} value={props.requestForm.priority} onChange={(event) => props.setRequestForm({ ...props.requestForm, priority: event.target.value })}><option>low</option><option>medium</option><option>high</option><option>urgent</option></select></Field><Field label="Required by"><input type="date" className={INPUT_CLASS} value={props.requestForm.requiredBy} onChange={(event) => props.setRequestForm({ ...props.requestForm, requiredBy: event.target.value })} /></Field></div></FormShell>
}

function SpecialistQueues({ config, navigationContext }) {
  return <section className="workspace-card p-5"><Header title="Specialist queues" description="Department coordination stays here; specialist production behavior remains in its existing Studio or Workshop." />{config.specialists.length ? <div className="grid gap-3 md:grid-cols-2">{config.specialists.map((item) => <Link key={item.path} to={appendWorkshopNavigation(item.path, { ...navigationContext, workshopTab: '' })} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-canvas)] p-4 hover:border-[var(--anka-violet)] focus:ring-2 focus:ring-[var(--anka-focus)]"><p className="font-medium text-[var(--anka-ink)]">{item.name}</p><p className="mt-2 text-sm leading-6 text-[var(--anka-muted)]">{item.description}</p></Link>)}</div> : <Empty title="No separate specialist queue" description="Development coordination and its existing supported actions remain on this workspace." />}</section>
}

function FormShell({ title, description, onSubmit, saving, children }) {
  return <section className="workspace-card p-5"><Header title={title} description={description} /><form onSubmit={onSubmit} className="space-y-4">{children}<button disabled={saving} className="w-full rounded-xl bg-[var(--anka-violet)] px-4 py-2.5 text-sm font-semibold text-[var(--anka-on-violet)] hover:brightness-110 disabled:opacity-50">{saving ? 'Saving…' : title}</button></form></section>
}

export { DEPARTMENT_CONFIG }
